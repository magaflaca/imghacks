const REJECTED = /polic|safety|prohibited|filter|blocked|moderat|contenido/i;

const MISHAPS = [
  'la magia no funciono. prueba otra vez.',
  'el hechizo se deshizo a medio camino. otra vez?',
  'se me acabaron las chispas. dame un momento y repite.',
  'se me cayo el pincel. intentalo de nuevo.',
];

// Traduce un fallo tecnico a algo amable; el motivo real queda en el registro del servidor.
export const mishap = (reason) =>
  REJECTED.test(reason)
    ? 'la magia no quiso con esa idea. cuentamela de otra forma.'
    : MISHAPS[Math.floor(Math.random() * MISHAPS.length)];
