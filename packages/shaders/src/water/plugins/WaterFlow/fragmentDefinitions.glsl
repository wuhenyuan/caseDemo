#ifdef USE_NORMALMAP_TANGENTSPACE
#ifdef WATERFLOW
varying mat3 vBumpMatrix_WaterFlow;
varying vec2 vUV_WaterFlow;
varying vec2 vWaterDirection_WaterFlow;

vec3 perturbNormal(mat3 cotangentFrame, vec3 textureSample, vec2 scale) {
    vec3 mapN = textureSample.xyz * 2.0 - 1.0;
    mapN.xy *= scale;
    return normalize(cotangentFrame * mapN);
}
#endif
#endif
