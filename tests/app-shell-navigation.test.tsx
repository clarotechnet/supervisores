import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/AppShell";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, isController: false }),
}));
vi.mock("@/hooks/useTheme", () => ({
  useTheme: () => ({ theme: "dark", toggleTheme: vi.fn() }),
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));

async function renderMenu(url: string) {
  const root = createRootRoute({ component: () => <AppShell>Conteúdo de teste</AppShell> });
  const pages = [
    "/admin",
    "/admin/quark",
    "/admin/usuarios",
    "/admin/relatorios",
    "/visita-tecnica",
  ];
  const router = createRouter({
    routeTree: root.addChildren(
      pages.map((path) => createRoute({ getParentRoute: () => root, path })),
    ),
    history: createMemoryHistory({ initialEntries: [url] }),
    trailingSlash: "preserve", // Test the rendered menu, not the server's URL redirect.
    isServer: true,
  });
  await router.load();
  return renderToStaticMarkup(<RouterProvider router={router} />);
}

describe("menu principal", () => {
  it.each([
    ["/admin/quark", "/admin/quark"],
    ["/admin/usuarios", "/admin/usuarios"],
    ["/admin/relatorios", "/admin/relatorios"],
    ["/admin", "/admin"],
    ["/admin/", "/admin"],
    ["/admin?visao=equipe", "/admin"],
    ["/visita-tecnica?view=revisitas", "/visita-tecnica"],
  ])("destaca somente %s no menu", async (url, expected) => {
    const markup = await renderMenu(url);
    const links = Array.from(
      markup.matchAll(/<a\b([^>]*)>/g),
      ([, attributes]) => attributes ?? "",
    );
    const href = (attributes: string) => attributes.match(/\bhref="([^"]+)"/)?.[1];
    expect(links.filter((link) => link.includes('aria-current="page"')).map(href)).toEqual([
      expected,
    ]);
    expect(
      links.filter((link) => link.includes("shadow-[inset_3px_0_0_var(--area)]")).map(href),
    ).toEqual([expected]);
  });
});
