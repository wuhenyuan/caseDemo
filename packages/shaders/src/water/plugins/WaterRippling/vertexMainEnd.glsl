#ifdef WATERRIPPLING
vec4 vwPosition4 = modelMatrix * vec4(transformed, 1.0);
vwPosition = vwPosition4.xyz;
#endif
