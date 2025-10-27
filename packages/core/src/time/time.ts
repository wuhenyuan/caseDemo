export interface ITimeSource {
  getDeltaSeconds(): number;
  getElapsedSeconds(): number;
}

export interface IMotionVectorsProvider {
  enable: boolean;
}
