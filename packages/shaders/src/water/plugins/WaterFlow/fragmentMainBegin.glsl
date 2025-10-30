#ifdef WATERFLOW
#ifdef USE_NORMALMAP_TANGENTSPACE
  #ifdef USEFLOWMAP
vec2 bumpUV_WaterFlow = (vBumpMatrix_WaterFlow * vec3(vUV_WaterFlow, 1.0)).xy;
vec2 flowUV_WaterFlow = (vFlowTextureMatrix_WaterFlow * vec4(vUV_WaterFlow, 1.0, 0.0)).xy;
vec2 flowDirection_WaterFlow = (texture2D(flowmap_WaterFlow, flowUV_WaterFlow).xy - 128.0 / 255.0) * 2.0;
float factor0_WaterFlow = fract(iTime_WaterFlow / 10.0 * speed_WaterFlow);
float factor1_WaterFlow = fract(iTime_WaterFlow / 10.0 * speed_WaterFlow + 0.5);
vec2 vUV0_WaterFlow = bumpUV_WaterFlow + flowDirection_WaterFlow * factor0_WaterFlow;
vec2 vUV1_WaterFlow = bumpUV_WaterFlow + flowDirection_WaterFlow * factor1_WaterFlow;
  #endif
#endif
#endif
