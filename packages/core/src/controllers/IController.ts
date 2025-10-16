export interface IController {
  attach(): void;
  update(deltaSeconds: number): void;
  detach(): void;
}
