import type { ReactNode } from "react";
import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, useRouteError } from "react-router";
import "./root.css";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className="h-full overflow-hidden bg-[#14110f]">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Arraona</title>
        <meta name="description" content="Mundo abierto original ambientado en el centro real de Sabadell." />
        <Meta />
        <Links />
      </head>
      <body className="m-0 h-full overflow-hidden bg-[#14110f] font-[system-ui,sans-serif] text-[#f4ece0]">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

export default function Root() {
  return <Outlet />;
}

export function HydrateFallback() {
  return <p className="m-0 grid min-h-full place-content-center text-center">Cargando Arraona…</p>;
}

export function ErrorBoundary() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error);
  return (
    <main className="m-0 grid min-h-full place-content-center text-center [&_a]:text-inherit">
      <h1>El juego se ha detenido</h1>
      <p>{message}</p>
      <a href="/">Volver a cargar</a>
    </main>
  );
}
