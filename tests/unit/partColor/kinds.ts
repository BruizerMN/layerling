/** Every shape kind as a colour source, in a cut group with a box and a hole. */
import type { WorkplaneShape } from "@/types/layerling";
import { primitive } from "../groupIntegrity/support";
import { group } from "./harness";

export const KINDS = [
  "box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus",
  "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "roof",
  "ring", "text", "gear", "thread", "vase", "honeycomb", "gridfinity", "icosahedron", "bentTube", "hinge", "loft", "snapFit",
];

export const kindGroup = (kind: string): Promise<WorkplaneShape> => {
  const source = primitive("s", kind as WorkplaneShape["kind"], { color: "#ff0000", width: 20, depth: 20, height: 20, size: 20, x: 0, z: 0, elevation: 0, rotation: 0, rotationX: 0, rotationZ: 0, ...(kind === "text" ? { text: "Ab", font: "Sans" } : {}) });
  return group([source, primitive("b", "box", { color: "#0000ff", x: 12, width: 20, depth: 20, height: 20 }), primitive("h", "box", { hole: true, x: 6, width: 3, depth: 60, height: 3, elevation: 8 })]);
};
