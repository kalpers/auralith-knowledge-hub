"use client";

import { useState, type ReactNode } from "react";

import { compareCells } from "./compare-cells";

export type SortableRow = { cells: ReactNode; keys: string[] };
type Header = { node: ReactNode; name: string; color?: string };

/** Sorting changes only what this reader sees. */
export function SortableTable(props: { columns: ReactNode; headers: Header[]; rows: SortableRow[] }) {
  const [sort, setSort] = useState<{ column: number; down: boolean }>();
  const order = props.rows.map((row, index) => ({ ...row, index }));
  if (sort) {
    order.sort((a, b) => {
      const result = compareCells(a.keys[sort.column], b.keys[sort.column]);
      return (sort.down ? -result : result) || a.index - b.index;
    });
  }
  const next = (column: number) => {
    if (sort?.column !== column) setSort({ column, down: false });
    else setSort(sort.down ? undefined : { column, down: true });
  };

  return (
    <div className="table-scroll" tabIndex={0} role="group" aria-label="Table">
      <table>
        {props.columns}
        <thead>
          <tr>
            {props.headers.map((header, column) => {
              const sorted = sort?.column === column;
              return (
                <th
                  key={column}
                  scope="col"
                  data-cell-color={header.color}
                  aria-sort={sorted ? (sort.down ? "descending" : "ascending") : "none"}
                >
                  {header.node}
                  <button
                    type="button"
                    className="sort-button"
                    aria-label={`Sort by ${header.name || `column ${column + 1}`}`}
                    onClick={() => next(column)}
                  >
                    {sorted ? (sort.down ? "▼" : "▲") : "↕"}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {order.map((row) => (
            <tr key={row.index}>{row.cells}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
