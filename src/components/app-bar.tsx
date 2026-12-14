import { Bell, ChevronDown, Search } from "lucide-react";
import Link from "next/link";

import { COUNTED } from "@/modules/notifications/notifications";

import { AppearanceChoice } from "./appearance-choice";
import { Avatar } from "./avatar";
import { Logo } from "./logo";
import { Menu, MenuDivider, MenuHeading } from "./menu";
import { menuItemClass } from "./menu-styles";
import { QuickFind } from "./quick-find";
import { SignOutButton } from "./sign-out-button";

export type ShellAccount = {
  id: string;
  name: string;
  email: string | null;
  photo: string | null;
  appearance: "system" | "light" | "dark";
  permissions: string[];
};

const PLACES = [
  { href: "/", label: "Home" },
  { href: "/spaces", label: "Spaces" },
  { href: "/recent", label: "Recent" },
  { href: "/favorites", label: "Favorites" },
  { href: "/tasks", label: "My tasks" },
];

/** What organization admins and SBU admins manage, each shown only with its permission. */
const ADMIN = [
  { href: "/admin/users", label: "Users", permission: "users.view" },
  { href: "/admin/groups", label: "Organization groups", permission: "groups.manage" },
  { href: "/admin/templates", label: "Organization templates", permission: "templates.manage" },
  { href: "/admin/drawing-icons", label: "Drawing icons", permission: "drawing-icons.manage" },
  { href: "/admin/spaces", label: "Archived spaces", permission: "spaces.manage" },
  { href: "/admin/settings", label: "Organization settings", permission: "organization.manage-settings" },
  { href: "/admin/audit", label: "Audit log", permission: "audit.view" },
];

const barLink = "rounded-md px-2.5 py-1.5 text-sm font-medium text-fg hover:bg-hover";

/** The top bar on every signed-in screen (Phase 16, D7). Links only; every screen checks access. */
export function AppBar({ account, unread, waiting }: { account: ShellAccount; unread: number; waiting: number }) {
  const may = new Set(account.permissions);
  const admin = ADMIN.filter((item) => may.has(item.permission));
  const unreadText =
    unread === 0 ? "Notifications" : `Notifications (${unread >= COUNTED ? `${COUNTED - 1}+` : unread} unread)`;

  return (
    <header data-app-bar className="sticky top-0 z-30 border-b border-line bg-canvas">
      <div className="flex h-14 items-center gap-2 px-3 sm:px-4">
        <Link href="/" className="mr-1 shrink-0 rounded-md p-1" aria-label="Auralith Knowledge Hub home">
          <Logo />
        </Link>
        <nav aria-label="Your places" className="hidden items-center gap-0.5 lg:flex">
          {PLACES.map((place) => (
            <Link key={place.href} href={place.href} className={barLink}>
              {place.label}
            </Link>
          ))}
        </nav>
        <div className="lg:hidden">
          <Menu label="Go to" align="start" buttonClassName={`${barLink} inline-flex items-center gap-1`} button={<>Go to <ChevronDown aria-hidden size={16} /></>}>
            <nav aria-label="Your places">
              {PLACES.map((place) => (
                <Link key={place.href} href={place.href} className={menuItemClass}>
                  {place.label}
                </Link>
              ))}
            </nav>
          </Menu>
        </div>

        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
          <form autoComplete="off" method="get" action="/search" role="search" className="relative hidden max-w-sm flex-1 md:flex">
            <input
              autoComplete="off"
              name="q"
              aria-label="Search"
              placeholder="Search"
              maxLength={200}
              className="h-9 w-full rounded-md border border-control bg-sidebar py-1 pr-10 pl-3 text-sm"
            />
            <button className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted hover:text-fg">
              <Search aria-hidden size={16} />
              <span className="sr-only">Search</span>
            </button>
          </form>
          <QuickFind />
          {waiting > 0 && (
            <nav aria-label="Space requests">
              <Link href="/space-requests" className={`${barLink} hidden sm:inline-flex`}>{`Space requests (${waiting} waiting)`}</Link>
            </nav>
          )}
          <nav aria-label="Notifications">
            <Link href="/notifications" className="relative flex h-9 w-9 items-center justify-center rounded-md text-fg hover:bg-hover">
              <Bell aria-hidden size={20} />
              <span className="sr-only">{unreadText}</span>
              {unread > 0 && (
                <span
                  aria-hidden
                  data-count={unread >= COUNTED ? `${COUNTED - 1}+` : String(unread)}
                  className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[11px] leading-none font-bold text-canvas after:content-[attr(data-count)]"
                />
              )}
            </Link>
          </nav>
          <Menu
            label={`Your account, ${account.name}`}
            buttonClassName="flex items-center gap-1 rounded-full p-0.5 hover:bg-hover"
            button={<Avatar name={account.name} photo={account.photo} size={32} />}
          >
            <div className="flex items-center gap-3 px-3 py-2">
              <Avatar name={account.name} photo={account.photo} size={36} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{account.name}</p>
                {account.email && <p className="truncate text-xs text-muted">{account.email}</p>}
              </div>
            </div>
            <MenuDivider />
            <Link href={`/people/${account.id}`} className={menuItemClass}>My profile</Link>
            <Link href="/account" className={menuItemClass}>My account</Link>
            <Link href="/account/notifications" className={menuItemClass}>Watching and email</Link>
            <Link href="/sbus" className={menuItemClass}>SBUs</Link>
            <Link href="/space-requests" className={menuItemClass}>Space moves and copies</Link>
            <MenuDivider />
            <MenuHeading>Appearance</MenuHeading>
            <AppearanceChoice current={account.appearance} />
            {admin.length > 0 && (
              <>
                <MenuDivider />
                <MenuHeading>Administration</MenuHeading>
                {admin.map((item) => (
                  <Link key={item.href} href={item.href} className={menuItemClass}>
                    {item.label}
                  </Link>
                ))}
              </>
            )}
            <MenuDivider />
            <SignOutButton className={menuItemClass} />
          </Menu>
        </div>
      </div>
    </header>
  );
}
