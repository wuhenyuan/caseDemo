#ifdef WATERRIPPLING
float intensity = mix(0.01, 0.05, smoothstep(0.1, 0.6, abs(fract(0.05 * iTime_WaterRippling + .5) * 2. - 1.)));
vec3 normal_WaterRippling = calcNormal_WaterRippling(mod(vwPosition.xz, 1.0) * 10., iTime_WaterRippling);
normal_WaterRippling = cameraNormalMatrix * normal_WaterRippling;
normal = mix(normal, normal_WaterRippling, 0.4);
#endif
