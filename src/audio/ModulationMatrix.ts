export type ModulationPolarity = 'unipolar' | 'bipolar';

export interface ModulationRouteOptions {
  depth?: number;
  polarity?: ModulationPolarity;
  enabled?: boolean;
}

interface ModulationSource {
  node: AudioNode;
  polarity: ModulationPolarity;
}

interface ModulationDestination {
  parameter: AudioParam;
  baseValue: number;
  minimum: number;
  maximum: number;
}

interface ModulationRoute {
  sourceId: string;
  destinationId: string;
  depth: GainNode;
  transform: GainNode | null;
  offset: ConstantSourceNode | null;
  polarity: ModulationPolarity;
  enabled: boolean;
}

/** Audio-rate modulation matrix: any registered signal can modulate any registered AudioParam. */
export class ModulationMatrix {
  private sources = new Map<string, ModulationSource>();
  private destinations = new Map<string, ModulationDestination>();
  private routes = new Map<string, ModulationRoute>();

  constructor(private readonly context: BaseAudioContext) {}

  registerSource(id: string, node: AudioNode, polarity: ModulationPolarity = 'unipolar') {
    this.sources.set(id, { node, polarity });
  }

  registerParameter(id: string, parameter: AudioParam, limits: { minimum: number; maximum: number }) {
    this.destinations.set(id, {
      parameter,
      baseValue: parameter.value,
      minimum: limits.minimum,
      maximum: limits.maximum,
    });
  }

  setBaseValue(id: string, value: number) {
    const destination = this.destinations.get(id);
    if (!destination) throw new Error(`Unknown modulation destination: ${id}`);
    destination.baseValue = Math.max(destination.minimum, Math.min(destination.maximum, value));
    destination.parameter.setTargetAtTime(destination.baseValue, this.context.currentTime, 0.015);
  }

  connect(routeId: string, sourceId: string, destinationId: string, options: ModulationRouteOptions = {}) {
    if (this.routes.has(routeId)) throw new Error(`Modulation route already exists: ${routeId}`);
    const source = this.sources.get(sourceId);
    const destination = this.destinations.get(destinationId);
    if (!source || !destination) throw new Error('Both modulation endpoints must be registered.');
    const polarity = options.polarity ?? source.polarity;
    const depth = this.context.createGain();
    depth.gain.value = options.enabled === false ? 0 : (options.depth ?? 0);
    let transform: GainNode | null = null;
    let offset: ConstantSourceNode | null = null;
    if (source.polarity !== polarity) {
      transform = this.context.createGain();
      offset = this.context.createConstantSource();
      if (source.polarity === 'unipolar' && polarity === 'bipolar') {
        transform.gain.value = 2;
        offset.offset.value = -1;
      } else {
        transform.gain.value = 0.5;
        offset.offset.value = 0.5;
      }
      source.node.connect(transform);
      transform.connect(depth);
      offset.connect(depth);
      offset.start();
    } else {
      source.node.connect(depth);
    }
    depth.connect(destination.parameter);
    this.routes.set(routeId, { sourceId, destinationId, depth, transform, offset, polarity, enabled: options.enabled !== false });
  }

  configure(routeId: string, options: ModulationRouteOptions) {
    const route = this.routes.get(routeId);
    if (!route) throw new Error(`Unknown modulation route: ${routeId}`);
    if (options.depth !== undefined || options.enabled !== undefined) {
      const current = route.depth.gain.value;
      route.depth.gain.setTargetAtTime(
        options.enabled === false ? 0 : (options.depth ?? current),
        this.context.currentTime,
        0.015,
      );
    }
    if (options.polarity) route.polarity = options.polarity;
    if (options.enabled !== undefined) route.enabled = options.enabled;
  }

  disconnect(routeId: string) {
    const route = this.routes.get(routeId);
    if (!route) return;
    route.depth.disconnect();
    route.transform?.disconnect();
    if (route.offset) { try { route.offset.stop(); } catch { /* already stopped */ } route.offset.disconnect(); }
    this.routes.delete(routeId);
  }

  listRoutes() {
    return [...this.routes.entries()].map(([id, route]) => ({
      id, source: route.sourceId, destination: route.destinationId,
      polarity: route.polarity, enabled: route.enabled, depth: route.depth.gain.value,
    }));
  }

  dispose() {
    for (const id of [...this.routes.keys()]) this.disconnect(id);
    this.sources.clear();
    this.destinations.clear();
  }
}
