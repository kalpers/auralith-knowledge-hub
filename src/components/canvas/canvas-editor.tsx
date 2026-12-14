"use client";

import "@xyflow/react/style.css";

import type { Editor } from "@tiptap/core";
import { redo as historyRedo, undo as historyUndo } from "@tiptap/pm/history";
import {
  Background,
  BaseEdge,
  ConnectionMode,
  Controls,
  Handle,
  MiniMap,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { readableTextOn } from "@/infrastructure/color/contrast";
import { readCanvasPresence, type LiveEditor } from "@/modules/collaboration/live-protocol";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import { drawLine, drawShape, type Box } from "@/modules/pages/canvas-drawing";
import { serviceName, VENDORS, type Vendor } from "@/modules/pages/cloud-services";
import type { Canvas, CanvasShape, LineAttrs, ShapeAttrs } from "@/modules/pages/content";
import {
  COLORS,
  HOLDER_KINDS,
  ICON_NAMES,
  LINE_SIDES,
  MAX_CANVAS_DESCRIPTION,
  MAX_CANVAS_TEXT,
  SHAPE_ICONS,
  SHAPE_KINDS,
  SHAPE_NAMES,
  type LineSide,
} from "@/modules/pages/content-options";

import { LineFigure, ShapeFigure } from "../canvas-picture";
import { useMode } from "../diagram";
import { Choice, named, ToolButton } from "../editor/toolbar";
import { buttonClass } from "../fields";
import { heldBy, parentOf, tidyPositions } from "./canvas-layout";
import { LibraryPalette } from "./canvas-libraries";
import { canvasOf, editCanvas, findCanvas, uploadedIconsOf, type CanvasEdit } from "./canvas-model";
import {
  lineContent,
  PALETTE,
  PALETTE_ITEMS,
  shapeContent,
  startingSet,
  STARTING_SETS,
  type PaletteItem,
} from "./canvas-starters";
import { useUploadedIcons } from "./drawing-icon-store";

// The full-window drawing editor (D6). The page's draft holds the drawing; this shows it with React
// Flow and turns each finished gesture into one change of the draft, which everyone then sees.

type Mark = { name: string; initials: string; color: string };
type ShapeData = { attrs: ShapeAttrs; others: Mark[] };
type ShapeNode = Node<ShapeData, "shape">;
type LineEdge = Edge<{ attrs: LineAttrs }, "line">;

type Actions = {
  editing: string | undefined;
  startEditing: (id: string) => void;
  finishText: (id: string, text: string | undefined, next?: "child" | "sibling") => void;
  resized: (id: string, box: Box) => void;
};
const ActionsContext = createContext<Actions | null>(null);
/** Uploaded icons the drawing uses, as they arrive (Phase 22). */
const IconsContext = createContext<Readonly<Record<string, IconView>>>({});

/** A shape's kind in words, naming its service or uploaded icon (Phase 22). */
function kindOf(attrs: ShapeAttrs, icons: Readonly<Record<string, IconView>>): string {
  if (attrs.service) return serviceName(attrs.service) ?? SHAPE_NAMES[attrs.kind];
  if (attrs.iconId) return icons[attrs.iconId] ? `Icon, ${icons[attrs.iconId].name}` : "Icon, not found";
  return SHAPE_NAMES[attrs.kind];
}
/** Where each shape is now, while it is dragged or resized too, so lines follow it. */
const BoxesContext = createContext<ReadonlyMap<string, Box>>(new Map());

const SIDES: Record<LineSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};
const isLineSide = (value: unknown): value is LineSide => (LINE_SIDES as readonly unknown[]).includes(value);

function ShapeView({ id, data, selected, width, height }: NodeProps<ShapeNode>) {
  const actions = useContext(ActionsContext)!;
  const icons = useContext(IconsContext);
  const w = width ?? data.attrs.width;
  const h = height ?? data.attrs.height;
  const drawn = drawShape({ type: "canvasShape", attrs: { ...data.attrs, x: 0, y: 0, width: w, height: h } });
  const editing = actions.editing === id;
  return (
    <div className="canvas-node" onDoubleClick={() => actions.startEditing(id)}>
      <NodeResizer
        isVisible={selected && !editing}
        minWidth={24}
        minHeight={24}
        onResizeEnd={(_event, box) => actions.resized(id, box)}
      />
      <svg className="canvas-picture" width={w} height={h} viewBox={`0 0 ${w} ${h}`} overflow="visible" aria-hidden>
        <ShapeFigure shape={drawn} icons={icons} prefix="dlg-" />
      </svg>
      {data.others.length > 0 && (
        <span className="canvas-others" style={{ borderColor: data.others[0].color }}>
          {data.others.map((mark) => (
            <span key={mark.name} title={mark.name} style={{ background: mark.color, color: readableTextOn(mark.color) }}>
              {mark.initials}
            </span>
          ))}
        </span>
      )}
      {LINE_SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={SIDES[side]} className="canvas-handle" />
      ))}
      {editing && <TextBox id={id} text={data.attrs.text ?? ""} />}
    </div>
  );
}

/** Typing a shape's text in place. Enter keeps it, Escape doesn't; Tab adds a topic below. */
function TextBox({ id, text }: { id: string; text: string }) {
  const actions = useContext(ActionsContext)!;
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const finish = (keep: boolean, next?: "child" | "sibling") => {
    if (done.current) return;
    done.current = true;
    actions.finishText(id, keep ? value : undefined, next);
  };
  return (
    <textarea
      autoFocus
      autoComplete="off"
      aria-label="Shape text"
      className="canvas-text nodrag nowheel nopan"
      value={value}
      maxLength={MAX_CANVAS_TEXT}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") finish(false);
        else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Tab") {
          event.preventDefault();
          finish(true, "child");
        }
      }}
    />
  );
}

function LineView({ source, target, data, selected }: EdgeProps<LineEdge>) {
  const boxes = useContext(BoxesContext);
  const drawn = data && drawLine({ type: "canvasLine", attrs: { ...data.attrs, from: source, to: target } }, boxes);
  if (!drawn) return null;
  return (
    <g className="canvas-edit-line" data-selected={selected || undefined}>
      <LineFigure line={drawn} />
      <BaseEdge path={drawn.d} interactionWidth={18} style={{ stroke: "transparent" }} />
    </g>
  );
}

const nodeTypes = { shape: ShapeView };
const edgeTypes = { line: LineView };

/** Others' selections in this drawing, by shape (4.1, 4.3). */
function useOthers(editor: Editor, canvasId: string, selected: string[]): Map<string, Mark[]> {
  const awareness = useMemo(() => {
    const caret = editor.extensionManager.extensions.find(({ name }) => name === "collaborationCaret");
    return (caret?.options as { provider?: { awareness?: Awareness } } | undefined)?.provider?.awareness;
  }, [editor]);
  const [others, setOthers] = useState(new Map<string, Mark[]>());
  const shown = selected.slice(0, 50).join(",");
  useEffect(() => {
    awareness?.setLocalStateField("canvas", { id: canvasId, selected: shown ? shown.split(",") : [] });
  }, [awareness, canvasId, shown]);
  useEffect(() => {
    if (!awareness) return;
    const read = () => {
      const found = new Map<string, Mark[]>();
      for (const [clientId, state] of awareness.getStates()) {
        if (clientId === awareness.clientID) continue;
        const presence = readCanvasPresence(state.canvas);
        const user = state.user as LiveEditor | undefined;
        if (!presence || presence.id !== canvasId || !user?.name) continue;
        for (const id of presence.selected) {
          found.set(id, [...(found.get(id) ?? []), { name: user.name, initials: user.initials, color: user.color }]);
        }
      }
      setOthers(found);
    };
    read();
    awareness.on("change", read);
    return () => {
      awareness.off("change", read);
      awareness.setLocalStateField("canvas", null);
    };
  }, [awareness, canvasId]);
  return others;
}

type Awareness = {
  clientID: number;
  getStates: () => Map<number, Record<string, unknown>>;
  setLocalStateField: (field: string, value: unknown) => void;
  on: (event: "change", listener: () => void) => void;
  off: (event: "change", listener: () => void) => void;
};

/** The drawing as it is in the draft now, read again after every change. */
function useCanvas(editor: Editor, canvasId: string): Canvas | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      editor.on("transaction", listener);
      return () => void editor.off("transaction", listener);
    },
    [editor],
  );
  const node = useSyncExternalStore(subscribe, () => findCanvas(editor, canvasId)?.node, () => undefined);
  return useMemo(() => (node ? canvasOf(node) : undefined), [node]);
}

const shapesOf = (canvas: Canvas | undefined) =>
  (canvas?.content ?? []).filter((node): node is CanvasShape => node.type === "canvasShape");

type Props = {
  editor: Editor;
  canvasId: string;
  /** Pages a shape may link to. */
  pages: { id: string; label: string }[];
  onClose: () => void;
};

export function CanvasEditor(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasDialog {...props} />
    </ReactFlowProvider>
  );
}

function CanvasDialog({ editor, canvasId, pages, onClose }: Props) {
  const canvas = useCanvas(editor, canvasId);
  const flow = useReactFlow<ShapeNode, LineEdge>();
  const mode = useMode();
  const [nodes, setNodes] = useState<ShapeNode[]>([]);
  const [edges, setEdges] = useState<LineEdge[]>([]);
  const [editing, setEditing] = useState<string>();
  const [message, setMessage] = useState("");
  /** Shapes being dragged or resized here, which keep their place until the gesture ends. */
  const moving = useRef(new Set<string>());
  /** A shape just added, to select once it arrives. */
  const pending = useRef<{ id: string; edit: boolean }>(undefined);
  const dialog = useRef<HTMLDivElement>(null);
  const selected = useMemo(
    () => [...nodes.filter((node) => node.selected), ...edges.filter((edge) => edge.selected)].map(({ id }) => id),
    [nodes, edges],
  );
  const others = useOthers(editor, canvasId, selected);
  const icons = useUploadedIcons(uploadedIconsOf(canvas));

  const edit = useCallback((change: CanvasEdit) => editCanvas(editor, canvasId, change), [editor, canvasId]);

  // The draft changed, here or elsewhere: show it, keeping what is selected and what is moving.
  useEffect(() => {
    if (!canvas) return;
    const arrived = pending.current;
    setNodes((before) => {
      const old = new Map(before.map((node) => [node.id, node]));
      return shapesOf(canvas).map(({ attrs }) => {
        const was = old.get(attrs.id);
        const keep = was && moving.current.has(attrs.id);
        return {
          id: attrs.id,
          type: "shape" as const,
          position: keep ? was.position : { x: attrs.x, y: attrs.y },
          width: keep ? was.width : attrs.width,
          height: keep ? was.height : attrs.height,
          selected: arrived ? arrived.id === attrs.id : Boolean(was?.selected),
          zIndex: HOLDER_KINDS.includes(attrs.kind) ? -1 : 0,
          ariaLabel: `${kindOf(attrs, icons)}: ${attrs.text?.replaceAll("\n", " ") || "no text"}`,
          data: { attrs, others: [] },
        };
      });
    });
    const ids = new Set(shapesOf(canvas).map(({ attrs }) => attrs.id));
    const names = new Map(shapesOf(canvas).map(({ attrs }) => [attrs.id, attrs.text?.replaceAll("\n", " ") || SHAPE_NAMES[attrs.kind]]));
    setEdges((before) => {
      const old = new Map(before.map((edge) => [edge.id, edge]));
      return (canvas.content ?? []).flatMap((node) => {
        if (node.type !== "canvasLine" || !ids.has(node.attrs.from) || !ids.has(node.attrs.to)) return [];
        const { attrs } = node;
        return [
          {
            id: attrs.id,
            type: "line" as const,
            source: attrs.from,
            target: attrs.to,
            sourceHandle: attrs.fromSide ?? null,
            targetHandle: attrs.toSide ?? null,
            ariaLabel: `Line from ${names.get(attrs.from)} to ${names.get(attrs.to)}${attrs.text ? `, ${attrs.text}` : ""}`,
            selected: arrived ? false : Boolean(old.get(attrs.id)?.selected),
            data: { attrs },
          },
        ];
      });
    });
    if (arrived && ids.has(arrived.id)) {
      pending.current = undefined;
      if (arrived.edit) setEditing(arrived.id);
    }
  }, [canvas, icons]);

  const shown = useMemo(
    () => nodes.map((node) => (others.has(node.id) ? { ...node, data: { ...node.data, others: others.get(node.id)! } } : node)),
    [nodes, others],
  );
  const boxes = useMemo(
    () =>
      new Map(
        nodes.map((node) => [
          node.id,
          { x: node.position.x, y: node.position.y, width: node.width ?? node.data.attrs.width, height: node.height ?? node.data.attrs.height },
        ]),
      ),
    [nodes],
  );

  const onNodesChange: OnNodesChange<ShapeNode> = useCallback((changes) => setNodes((before) => changes.applyTo(before)), []);
  const onEdgesChange: OnEdgesChange<LineEdge> = useCallback((changes) => setEdges((before) => changes.applyTo(before)), []);

  /** Puts the mind map's topics in place after a change, in the same step (D12). */
  const withLayout = useCallback(
    (change: CanvasEdit, after: Canvas): CanvasEdit => {
      if (after.attrs.layout !== "mindmap") return change;
      const update = new Map(change.update ?? []);
      for (const [id, place] of tidyPositions(after)) update.set(id, { ...update.get(id), ...place });
      // New shapes take their place as they are added.
      const add = change.add?.map((item) => {
        const place = update.get(String(item.attrs?.id));
        return place ? { ...item, attrs: { ...item.attrs, ...place } } : item;
      });
      return { ...change, update, add };
    },
    [],
  );

  /** Adds a topic below a topic, or beside it, joined to the topic it hangs from. */
  const addTopic = useCallback(
    (fromId: string, how: "child" | "sibling") => {
      if (!canvas) return;
      const from = shapesOf(canvas).find(({ attrs }) => attrs.id === fromId)?.attrs;
      if (!from) return;
      const parent = how === "child" ? fromId : (parentOf(canvas, fromId) ?? fromId);
      const topic = shapeContent(PALETTE_ITEMS.find(({ kind }) => kind === "topic")!, { x: from.x + from.width + 80, y: from.y + from.height + 20 });
      topic.attrs!.text = "Idea";
      const id = String(topic.attrs!.id);
      const line = lineContent(parent, id, { arrows: "none" });
      const after: Canvas = {
        ...canvas,
        content: [...(canvas.content ?? []), { type: "canvasShape", attrs: topic.attrs as ShapeAttrs }, { type: "canvasLine", attrs: line.attrs as LineAttrs }],
      };
      pending.current = { id, edit: true };
      edit(withLayout({ add: [topic, line] }, after));
    },
    [canvas, edit, withLayout],
  );

  const actions = useMemo<Actions>(
    () => ({
      editing,
      startEditing: (id) => setEditing(id),
      finishText: (id, text, next) => {
        setEditing(undefined);
        // Keys keep working on the shape once its text box is gone.
        requestAnimationFrame(() =>
          dialog.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus(),
        );
        if (text !== undefined) edit({ update: new Map([[id, { text: text.trim() ? text : null }]]) });
        if (next && canvas?.attrs.layout === "mindmap") addTopic(id, next);
      },
      resized: (id, box) => {
        moving.current.delete(id);
        edit({ update: new Map([[id, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }]]) });
      },
    }),
    [editing, edit, canvas, addTopic],
  );

  /** Adds a shape in the middle of what is in view. */
  const addShape = (item: PaletteItem) => {
    const rect = dialog.current?.querySelector(".react-flow")?.getBoundingClientRect();
    const middle = rect
      ? flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 0, y: 0 };
    // Each new shape a little further along, so they don't hide each other.
    const offset = (nodes.length % 6) * 16;
    const shape = shapeContent(item, { x: middle.x - item.width / 2 + offset, y: middle.y - item.height / 2 + offset });
    pending.current = { id: String(shape.attrs!.id), edit: false };
    edit({ add: [shape] });
  };

  const undo = () => {
    if (typeof editor.commands.undo === "function") editor.commands.undo();
    else historyUndo(editor.state, editor.view.dispatch);
  };
  const redo = () => {
    if (typeof editor.commands.redo === "function") editor.commands.redo();
    else historyRedo(editor.state, editor.view.dispatch);
  };

  const tidy = () => {
    if (!canvas) return;
    const update = new Map<string, Record<string, unknown>>();
    for (const [id, place] of tidyPositions(canvas)) update.set(id, place);
    edit({ update });
    setTimeout(() => void flow.fitView({ duration: 200 }), 50);
  };

  const removeSelected = () => edit({ remove: new Set(selected) });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
    const control = event.ctrlKey || event.metaKey;
    if (control && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (control && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (event.key === "Escape" && !editing) {
      event.preventDefault();
      onClose();
      return;
    }
    const one = selected.length === 1 ? nodes.find((node) => node.id === selected[0]) : undefined;
    if (!one) return;
    if (event.key === "F2" || (event.key === "Enter" && canvas?.attrs.layout !== "mindmap")) {
      event.preventDefault();
      setEditing(one.id);
    } else if (canvas?.attrs.layout === "mindmap" && (event.key === "Tab" || event.key === "Enter")) {
      event.preventDefault();
      addTopic(one.id, event.key === "Tab" || one.data.attrs.kind === "central" ? "child" : "sibling");
    }
  }

  // Focus starts in the editor, and goes back to the page when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    return () => before?.focus();
  }, []);

  const single = selected.length === 1 ? selected[0] : undefined;
  const shape = single ? shapesOf(canvas).find(({ attrs }) => attrs.id === single)?.attrs : undefined;
  const line = single
    ? (canvas?.content ?? []).find((node) => node.type === "canvasLine" && node.attrs.id === single)?.attrs as LineAttrs | undefined
    : undefined;

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Drawing editor" className="canvas-editor" onKeyDown={onKeyDown}>
      <div className="canvas-editor-bar">
        <h2 className="text-lg font-semibold">{canvas?.attrs.layout === "mindmap" ? "Mind map" : "Drawing"}</h2>
        <ToolButton onClick={undo}>Undo</ToolButton>
        <ToolButton onClick={redo}>Redo</ToolButton>
        <ToolButton disabled={!canvas?.content} onClick={tidy}>
          Tidy up
        </ToolButton>
        <ToolButton onClick={() => void flow.fitView({ duration: 200 })}>Show all</ToolButton>
        <span role="status" className="text-sm text-muted">
          {message || "Changes are saved to the draft as you go."}
        </span>
        <button type="button" onClick={onClose} className={`ml-auto ${buttonClass("primary")}`}>
          Done
        </button>
      </div>
      {!canvas ? (
        <p role="alert" className="p-4">
          This drawing was removed from the page.
        </p>
      ) : (
        <div className="canvas-editor-body">
          <nav aria-label="Shapes" className="canvas-editor-side">
            {PALETTE.map((group) => (
              <section key={group.name} aria-label={group.name}>
                <h3 className="mt-2 text-sm font-semibold">{group.name}</h3>
                <div className="flex flex-wrap gap-1">
                  {group.items.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className="canvas-palette-item"
                      aria-label={`Add ${item.label}${item.kind === "icon" ? " icon" : ""}`}
                      title={item.label}
                      onClick={() => addShape(item)}
                    >
                      <PaletteIcon item={item} />
                      <span className="canvas-palette-name">{item.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
            <LibraryPalette onAdd={addShape} />
          </nav>
          <div className="canvas-editor-flow">
            <ActionsContext.Provider value={actions}>
              <IconsContext.Provider value={icons}>
              <BoxesContext.Provider value={boxes}>
                <ReactFlow<ShapeNode, LineEdge>
                  nodes={shown}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  forceColorMode={mode}
                  connectionMode={ConnectionMode.Loose}
                  deleteKeyCode={editing ? null : ["Delete", "Backspace"]}
                  minZoom={0.1}
                  maxZoom={4}
                  fitView
                  onNodeDragStart={(_event, _node, dragged) => {
                    for (const node of dragged) moving.current.add(node.id);
                  }}
                  onNodeDragStop={(_event, _node, dragged) => {
                    const update = new Map<string, Record<string, unknown>>();
                    for (const node of dragged) {
                      moving.current.delete(node.id);
                      const x = Math.round(node.position.x);
                      const y = Math.round(node.position.y);
                      update.set(node.id, { x, y });
                      // What is inside a container moves with it (D13).
                      const was = node.data.attrs;
                      for (const inside of heldBy(canvas, node.id)) {
                        if (dragged.some(({ id }) => id === inside) || update.has(inside)) continue;
                        const held = shapesOf(canvas).find(({ attrs }) => attrs.id === inside)!.attrs;
                        update.set(inside, { x: held.x + x - was.x, y: held.y + y - was.y });
                      }
                    }
                    edit({ update });
                  }}
                  onConnect={(connection: Connection) => {
                    if (connection.source === connection.target) return;
                    edit({
                      add: [
                        lineContent(connection.source, connection.target, {
                          fromSide: isLineSide(connection.sourceHandle) ? connection.sourceHandle : null,
                          toSide: isLineSide(connection.targetHandle) ? connection.targetHandle : null,
                          arrows: canvas.attrs.layout === "mindmap" ? "none" : "end",
                        }),
                      ],
                    });
                  }}
                  onDelete={({ nodes: gone, edges: cut }) => {
                    edit({ remove: new Set([...gone, ...cut].map(({ id }) => id)) });
                    setMessage(`${gone.length + cut.length} removed. Undo brings them back.`);
                  }}
                >
                  <Background gap={16} />
                  <Controls showInteractive={false} />
                  <MiniMap pannable zoomable ariaLabel="Overview of the drawing" />
                </ReactFlow>
              </BoxesContext.Provider>
              </IconsContext.Provider>
            </ActionsContext.Provider>
          </div>
          <aside aria-label="Selected" className="canvas-editor-side">
            {shape ? (
              <ShapePanel
                key={shape.id}
                shape={shape}
                kind={kindOf(shape, icons)}
                canvas={canvas}
                pages={pages}
                set={(values) => edit({ update: new Map([[shape.id, values]]) })}
                connect={(to) => edit({ add: [lineContent(shape.id, to, { arrows: canvas.attrs.layout === "mindmap" ? "none" : "end" })] })}
                remove={removeSelected}
              />
            ) : line ? (
              <LinePanel
                key={line.id}
                line={line}
                set={(values) => edit({ update: new Map([[line.id, values]]) })}
                remove={removeSelected}
              />
            ) : selected.length > 1 ? (
              <Panel title={`${selected.length} selected`}>
                <Choice
                  label="Color"
                  value=""
                  options={[["", "Color..."], ["none", "No color"], ...named(COLORS)]}
                  onChange={(color) =>
                    edit({ update: new Map(selected.map((id) => [id, { color: color === "none" ? null : color }])) })
                  }
                />
                <ToolButton kind="secondary" onClick={removeSelected}>
                  Remove
                </ToolButton>
              </Panel>
            ) : (
              <CanvasPanel
                canvas={canvas}
                set={(values) => edit({ canvas: values })}
                addSet={(vendor) => {
                  // Below what is there, so nothing is covered.
                  const bottom = Math.max(0, ...shapesOf(canvas).map(({ attrs }) => attrs.y + attrs.height + 60));
                  const left = Math.min(0, ...shapesOf(canvas).map(({ attrs }) => attrs.x));
                  edit({ add: startingSet(vendor, { x: left, y: shapesOf(canvas).length > 0 ? bottom : 0 }) });
                  setMessage(`${VENDORS[vendor]} shapes added. Undo takes them away.`);
                  setTimeout(() => void flow.fitView({ duration: 200 }), 50);
                }}
              />
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function PaletteIcon({ item }: { item: PaletteItem }) {
  const drawn = drawShape({ type: "canvasShape", attrs: { id: "p", kind: item.kind, icon: item.icon, x: 0, y: 0, width: 40, height: item.kind === "icon" ? 40 : 28 } });
  return (
    <svg className="canvas-picture" width={40} height={item.kind === "icon" ? 26 : 28} viewBox={`0 0 40 ${item.kind === "icon" ? 26 : 28}`} aria-hidden>
      <ShapeFigure shape={drawn} />
    </svg>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function TextArea(props: { label: string; value: string; max: number; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {props.label}
      <textarea
        autoComplete="off"
        rows={3}
        value={props.value}
        maxLength={props.max}
        onChange={(event) => props.onChange(event.target.value)}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
    </label>
  );
}

function ShapePanel(props: {
  shape: ShapeAttrs;
  kind: string;
  canvas: Canvas;
  pages: { id: string; label: string }[];
  set: (values: Record<string, unknown>) => void;
  connect: (to: string) => void;
  remove: () => void;
}) {
  const { shape, set } = props;
  const others = shapesOf(props.canvas).filter(({ attrs }) => attrs.id !== shape.id);
  const ownIcon = !shape.service && !shape.iconId;
  return (
    <Panel title={props.kind}>
      <TextArea label="Text" value={shape.text ?? ""} max={MAX_CANVAS_TEXT} onChange={(text) => set({ text: text || null })} />
      <Choice label="Kind" value={shape.kind} options={SHAPE_KINDS.map((kind) => [kind, SHAPE_NAMES[kind]] as const)} onChange={(kind) => set({ kind })} />
      {shape.kind === "icon" && ownIcon && (
        <Choice label="Icon" value={shape.icon ?? "server"} options={SHAPE_ICONS.map((icon) => [icon, ICON_NAMES[icon]] as const)} onChange={(icon) => set({ icon })} />
      )}
      {shape.kind === "icon" && !ownIcon && (
        <ToolButton kind="secondary" onClick={() => set({ service: null, iconId: null, icon: "server" })}>
          Use a generic icon instead
        </ToolButton>
      )}
      <Choice label="Color" value={shape.color ?? ""} options={[["", "No color"], ...named(COLORS)]} onChange={(color) => set({ color: color || null })} />
      {props.pages.length > 0 && (
        <Choice
          label="Link to page"
          value={shape.pageId ?? ""}
          options={[["", "No link"], ...props.pages.map((page) => [page.id, page.label] as const)]}
          onChange={(pageId) => set({ pageId: pageId || null })}
        />
      )}
      {others.length > 0 && (
        <Choice
          label="Connect to"
          value=""
          options={[["", "Connect to..."], ...others.map(({ attrs }) => [attrs.id, attrs.text?.replaceAll("\n", " ") || SHAPE_NAMES[attrs.kind]] as const)]}
          onChange={(to) => to && props.connect(to)}
        />
      )}
      <ToolButton kind="secondary" onClick={props.remove}>
        Remove shape
      </ToolButton>
    </Panel>
  );
}

function LinePanel(props: { line: LineAttrs; set: (values: Record<string, unknown>) => void; remove: () => void }) {
  const { line, set } = props;
  return (
    <Panel title="Line">
      <TextArea label="Text" value={line.text ?? ""} max={MAX_CANVAS_TEXT} onChange={(text) => set({ text: text || null })} />
      <Choice label="Style" value={line.dash ?? "solid"} options={[["solid", "Solid"], ["dashed", "Dashed"]]} onChange={(dash) => set({ dash })} />
      <Choice label="Arrows" value={line.arrows ?? "end"} options={[["end", "At the end"], ["both", "At both ends"], ["none", "None"]]} onChange={(arrows) => set({ arrows })} />
      <Choice label="Color" value={line.color ?? ""} options={[["", "No color"], ...named(COLORS)]} onChange={(color) => set({ color: color || null })} />
      <ToolButton onClick={() => set({ from: line.to, to: line.from, fromSide: line.toSide ?? null, toSide: line.fromSide ?? null })}>
        Reverse
      </ToolButton>
      <ToolButton kind="secondary" onClick={props.remove}>
        Remove line
      </ToolButton>
    </Panel>
  );
}

function CanvasPanel({
  canvas,
  set,
  addSet,
}: {
  canvas: Canvas;
  set: (values: Record<string, unknown>) => void;
  addSet: (vendor: Vendor) => void;
}) {
  return (
    <Panel title="This drawing">
      <TextArea
        label="Description for people who can't see it"
        value={canvas.attrs.description}
        max={MAX_CANVAS_DESCRIPTION}
        onChange={(description) => set({ description })}
      />
      <Choice
        label="Kind of drawing"
        value={canvas.attrs.layout}
        options={[["free", "Placed by hand"], ["mindmap", "Mind map, laid out for you"]]}
        onChange={(layout) => set({ layout })}
      />
      {canvas.attrs.layout === "free" && (
        <Choice
          label="Add a starting set"
          value=""
          options={[["", "Choose a library..."], ...STARTING_SETS.map(({ vendor }) => [vendor, `${VENDORS[vendor]} services`] as const)]}
          onChange={(vendor) => vendor && addSet(vendor as Vendor)}
        />
      )}
      <p className="text-sm text-muted">
        Add shapes from the list. Drag from a shape&apos;s edge to another to connect them. Double-click or press F2 to
        type. In a mind map, Tab adds a topic below and Enter one beside.
      </p>
    </Panel>
  );
}
