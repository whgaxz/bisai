// Whole-cube rotations as facelet permutations, computed from the 3D coordinates of the
// net in cube.mjs's header (and cross-checked against its CORNER_FACELET table).
// rotateRecolor(s, PERM, FACE): out[PERM[i]] = FACES[FACE[faceIndex(s[i])]] -- the cube
// physically rotated, then colours renamed so the centres read U,R,F,D,L,B again.
// ROTX: (x,y,z)->(x,-z,y) (U->F, F->D, D->B, B->U). ROTZ: (x,y,z)->(-y,x,z) (U->L, R->U, D->R, L->D).
export const ROTX_PERM = [18, 19, 20, 21, 22, 23, 24, 25, 26, 15, 12, 9, 16, 13, 10, 17, 14, 11, 27, 28, 29, 30, 31, 32, 33, 34, 35, 53, 52, 51, 50, 49, 48, 47, 46, 45, 38, 41, 44, 37, 40, 43, 36, 39, 42, 8, 7, 6, 5, 4, 3, 2, 1, 0];
export const ROTZ_PERM = [42, 39, 36, 43, 40, 37, 44, 41, 38, 6, 3, 0, 7, 4, 1, 8, 5, 2, 24, 21, 18, 25, 22, 19, 26, 23, 20, 15, 12, 9, 16, 13, 10, 17, 14, 11, 33, 30, 27, 34, 31, 28, 35, 32, 29, 47, 50, 53, 46, 49, 52, 45, 48, 51];
export const ROTX_FACE = [2, 1, 3, 5, 4, 0];
export const ROTZ_FACE = [4, 0, 2, 1, 3, 5];
export const ROTX_FACE_INV = [5, 1, 0, 2, 4, 3];
export const ROTZ_FACE_INV = [1, 3, 2, 4, 0, 5];
