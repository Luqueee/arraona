export interface Client {
  readonly sessionId: string;
  send(topic: string, data: unknown): void;
}

export interface Room {
  readonly clients: Iterable<Client> & { readonly length: number; getById(id: string): Client | undefined };
  readonly clock: { setInterval(callback: () => void, milliseconds: number): void };
  onMessage(topic: string, handle: (client: Client, raw: unknown) => void): void;
  broadcast(topic: string, data: unknown): void;
}
