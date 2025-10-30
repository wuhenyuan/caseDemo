#ifdef WATER
vPositionC_Water = gl_Position;
vPositionW_Water = modelMatrix * vec4(position, 1.0);
#endif
