import { expect, test } from "bun:test";
import { network } from "tinfra";
import { addressLoader, searchAddress } from "../../app/ui/map/addresses";
import type { AddressFile } from "../../app/game/contracts";

test("address search recovers on retry after a failed or lost map download", async () => {
  const file: AddressFile = await Bun.file("public/world/addresses.json").json();
  const streets = file.streets.filter(({ name }) => name === "Carrer de Calderón");
  await using net = await network({
    services: {
      city: (request) =>
        new URL(request.url).pathname === "/world/addresses.json"
          ? Response.json({ ...file, streets })
          : new Response(null, { status: 404 }),
    },
  });
  const loaders = new Map<string, ReturnType<typeof addressLoader>>();
  const results = new Map<string, string>();
  await net.survives({
    example: { query: "calderon 10" },
    changes: 0,
    run: async (id, { query }) => {
      const load = loaders.get(id) ?? addressLoader(`${net.url.city}/world/addresses.json`);
      loaders.set(id, load);
      const data = await load();
      const [match] = searchAddress(data, query, () => false);
      if (match) results.set(id, match.label);
    },
    check: async (id) => {
      expect(results.get(id)).toBe("Carrer de Calderón, 10");
    },
  });
}, 30000);
