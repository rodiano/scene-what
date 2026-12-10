// Kun de dele af Babylon.js, som 3D-visningen (public/game3d.js) bruger.
// Byg public/vendor/babylon-lite.js med:  npm install && npm run build:babylon
export { Engine } from '@babylonjs/core/Engines/engine';
export { Scene } from '@babylonjs/core/scene';
export { Vector3, Matrix, Quaternion } from '@babylonjs/core/Maths/math.vector';
export { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
export { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
export { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
export { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
export { PointLight } from '@babylonjs/core/Lights/pointLight';
export { Mesh } from '@babylonjs/core/Meshes/mesh';
export { TransformNode } from '@babylonjs/core/Meshes/transformNode';
export { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
export { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
export { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
export { Texture } from '@babylonjs/core/Materials/Textures/texture';
export { GlowLayer } from '@babylonjs/core/Layers/glowLayer';
export { Viewport } from '@babylonjs/core/Maths/math.viewport';
import '@babylonjs/core/Culling/ray';                          // scene.createPickingRay
import '@babylonjs/core/Layers/effectLayerSceneComponent';     // GlowLayer
import '@babylonjs/core/Meshes/instancedMesh';                 // mesh.createInstance
