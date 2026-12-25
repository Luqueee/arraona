import { expect, test } from "bun:test";
import { network } from "tinfra";
import { addressLoader, searchAddress } from "../../apps/web/src/shared/addresses";
import type { AddressFile } from "@arraona/shared";

test("address search recovers on retry after a failed or lost map download", async () => {
  // Inline data: the published map is generated and is not available in a fresh checkout.
  const file: AddressFile = {
    streets: [
      {
        name: "Carrer de Calderón",
        numbers: [
          { n: "1", x: -7.6, z: 3.3 },
          { n: "10", x: 22.3, z: -19.3 },
        ],
      },
    ],
    landmarks: [],
  };
  await using net = await network({
    services: {
      city: (request) =>
        new URL(request.url).pathname === "/world/addresses.json"
          ? Response.json(file)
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
