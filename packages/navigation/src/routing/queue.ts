/** Edges by cost, the least first. */
export class Queue {
  private readonly ids: number[] = [];
  private readonly costs: number[] = [];

  get size() {
    return this.ids.length;
  }

  push(id: number, cost: number) {
    const { ids, costs } = this;
    let at = ids.length;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (costs[up]! <= cost) break;
      ids[at] = ids[up]!;
      costs[at] = costs[up]!;
      at = up;
    }
    ids[at] = id;
    costs[at] = cost;
  }

  pop(): { id: number; cost: number } {
    const { ids, costs } = this;
    const first = { id: ids[0]!, cost: costs[0]! };
    const id = ids.pop()!;
    const cost = costs.pop()!;
    if (ids.length === 0) return first;
    let at = 0;
    for (;;) {
      let down = 2 * at + 1;
      if (down >= ids.length) break;
      if (down + 1 < ids.length && costs[down + 1]! < costs[down]!) down++;
      if (costs[down]! >= cost) break;
      ids[at] = ids[down]!;
      costs[at] = costs[down]!;
      at = down;
    }
    ids[at] = id;
    costs[at] = cost;
    return first;
  }
}
