// Thins heavy character meshes so a whole wave stays smooth on mid-range phones.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { simplify, weld } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";

const triangles = document => document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())
  .reduce((sum, part) => sum + (part.getIndices() ?? part.getAttribute("POSITION")).getCount() / 3, 0);

export async function optimizeGlb(path, target) {
  await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    "meshopt.decoder": MeshoptDecoder,
    "draco3d.decoder": await draco3d.createDecoderModule()
  });
  const document = await io.read(path);
  const before = triangles(document);
  if (before > target) await document.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: target / before, error: 0.02 }));
  // Write plain geometry so the game needs no extra decoder.
  for (const extension of document.getRoot().listExtensionsUsed()) {
    if (/draco|meshopt_compression/.test(extension.extensionName)) extension.dispose();
  }
  await io.write(path, document);
  console.log(`[assets] optimised ${path}: ${before} -> ${triangles(document)} triangles`);
}
