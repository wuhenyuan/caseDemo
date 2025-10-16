export interface IRenderer {
  mount(container: HTMLElement): void;
  resize(width: number, height: number): void;
  start(): void;
  stop(): void;
  dispose(): void;
}
