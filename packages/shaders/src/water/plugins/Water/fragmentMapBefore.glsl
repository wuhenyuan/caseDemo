#ifdef WATER
// Multiply tint so standard map/lighting still take effect afterwards
diffuseColor.rgb *= texture2D(rampTexture_Water, vec2(0.5, 0.5)).rgb;
#endif
