const layers = ["app", "pages", "widgets", "features", "entities", "shared"];
const web = "apps/web/src/";
const adapters = /^(react(?:-dom)?|@react-three|zustand|@colyseus|colyseus)(\/|$)/;

export function checkClientBoundary(path: string, specifier: string, target?: string) {
  if (path.startsWith("packages/engine/src/") && adapters.test(specifier))
    return "engine cannot import a UI or network adapter";
  if (!path.startsWith(web) || !target?.startsWith(web)) return;
  return checkLayers(path.slice(web.length), target.slice(web.length));
}

function checkLayers(source: string, destination: string) {
  const [from, slice] = source.split("/");
  const [to, other, ...rest] = destination.split("/");
  const level = layers.indexOf(from!);
  if (level < 0 || (from === to && (slice === other || from === "app"))) return;
  if (layers.indexOf(to!) < level) return "web layer cannot import a higher layer";
  if (from === to && from !== "shared") return "web slices must not depend on siblings";
  if (!/^(?:index(?:\.ts)?)?$/.test(rest.join("/"))) return "import the public web slice";
}
