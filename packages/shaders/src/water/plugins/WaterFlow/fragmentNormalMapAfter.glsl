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
vec3 bumpColor = mix(texture2D(normalMap, vUV1_WaterFlow).xyz, texture2D(normalMap, vUV0_WaterFlow).xyz, 1.0 - abs(1.0 - 2.0 * factor0_WaterFlow));
normal = perturbNormal(tbn, bumpColor, normalScale);
  #else
vec2 vBumpUV2 = vec2(vBumpMatrix_WaterFlow * vec3(vUV_WaterFlow.yx * 0.721, 1.0)).yx;
vec3 bumpColor = mix(texture2D(normalMap, vNormalMapUv).xyz, texture2D(normalMap, vBumpUV2).xyz, 1.0 - normalMixLevel_WaterFlow);
normal = perturbNormal(tbn, bumpColor, normalScale);
  #endif
#endif
#endif
