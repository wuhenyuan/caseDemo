#ifdef WATERFLOW
#ifdef USE_NORMALMAP_TANGENTSPACE
attribute vec2 waterDirection;
varying mat3 vBumpMatrix_WaterFlow;
varying vec2 vUV_WaterFlow;
varying vec2 vWaterDirection_WaterFlow;
#endif
#endif
