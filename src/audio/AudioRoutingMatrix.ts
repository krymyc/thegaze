export interface AudioRouteOptions {
  gain?: number;
  feedback?: boolean;
}

/** Owns explicit audio edges. Connections are identified and can be changed without rebuilding nodes. */
export class AudioRoutingMatrix {
  private nodes = new Map<string, AudioNode>();
  private routes = new Map<string, { source: string; destination: string; gainNode: GainNode; feedback: boolean }>();

  constructor(private readonly context: BaseAudioContext) {}

  register(id: string, node: AudioNode) {
    if (this.nodes.has(id)) throw new Error(`Audio node already registered: ${id}`);
    this.nodes.set(id, node);
  }

  unregister(id: string) {
    for (const [routeId, route] of this.routes) {
      if (route.source === id || route.destination === id) this.disconnect(routeId);
    }
    this.nodes.delete(id);
  }

  connect(routeId: string, sourceId: string, destinationId: string, options: AudioRouteOptions = {}) {
    if (this.routes.has(routeId)) throw new Error(`Audio route already exists: ${routeId}`);
    const source = this.nodes.get(sourceId);
    const destination = this.nodes.get(destinationId);
    if (!source || !destination) throw new Error('Both audio route endpoints must be registered.');
    if ((sourceId === destinationId || this.wouldCreateCycle(sourceId, destinationId)) && !options.feedback) {
      throw new Error('This route creates a feedback cycle. Enable feedback explicitly and provide a delay stage.');
    }
    const gainNode = this.context.createGain();
    gainNode.gain.value = Math.max(0, Math.min(2, options.gain ?? 1));
    source.connect(gainNode);
    gainNode.connect(destination);
    this.routes.set(routeId, { source: sourceId, destination: destinationId, gainNode, feedback: options.feedback ?? false });
  }

  private wouldCreateCycle(sourceId: string, destinationId: string) {
    const pending = [destinationId];
    const visited = new Set<string>();
    while (pending.length) {
      const current = pending.pop()!;
      if (current === sourceId) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const route of this.routes.values()) if (route.source === current) pending.push(route.destination);
    }
    return false;
  }

  setGain(routeId: string, gain: number) {
    const route = this.routes.get(routeId);
    if (!route) throw new Error(`Unknown audio route: ${routeId}`);
    route.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(2, gain)), this.context.currentTime, 0.015);
  }

  disconnect(routeId: string) {
    const route = this.routes.get(routeId);
    if (!route) return;
    route.gainNode.disconnect();
    this.routes.delete(routeId);
  }

  listRoutes() {
    return [...this.routes.entries()].map(([id, route]) => ({
      id, source: route.source, destination: route.destination, feedback: route.feedback,
    }));
  }

  dispose() {
    for (const id of [...this.routes.keys()]) this.disconnect(id);
    this.nodes.clear();
  }
}
