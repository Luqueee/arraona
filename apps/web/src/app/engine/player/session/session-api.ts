import { cellAt, profile, runtime } from "@arraona/shared";
import { cells, requestCells } from "~/shared/world";

import { capture } from "../../frame-capture";
import { openHeight } from "./common";
import { endFlight } from "./flight";
import type { Session } from "./session";

export function installSessionApi(session: Session) {
  window.__arraona = {
    ...session.benchmark?.api,
    capture: profile ? capture : undefined,
    frame: async (...[x, z, height, targetX, targetZ, rise]) => {
      const ids = [...new Set([cellAt(x, z), cellAt(targetX, targetZ)])];
      if (!ids.every(cells.exists)) throw new Error(`Missing map cells for photograph: ${ids}`);
      const request = requestCells(ids);
      try {
        await request.visible;
        const ground = openHeight(x, z, Infinity);
        session.photo = (camera) => {
          camera.position.set(x, ground + height, z);
          camera.lookAt(targetX, ground + rise, targetZ);
        };
      } finally {
        request.release();
      }
    },
    teleport: async (x, z, heading) => {
      session.photo = null;
      const at = session.simulation.ground.clamp(x, z);
      const request = requestCells([cellAt(at.x, at.z)]);
      await request.ready;
      endFlight(session);
      session.simulation.teleport(x, z, heading);
      session.simulation.publish(runtime);
      session.rig.snap(heading);
      request.release();
    },
    state: () => session.snapshot(),
    input: (partial, seconds) => session.input.play(partial, seconds),
  };
}
