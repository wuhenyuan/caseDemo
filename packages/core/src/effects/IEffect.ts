export interface IEffect {
  readonly name: string;
  attach(): void;
  update(deltaSeconds: number): void;
  detach(): void;
}
