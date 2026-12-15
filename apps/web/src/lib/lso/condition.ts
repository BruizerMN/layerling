/** What is wrong with a linked object's accepted version, if anything: one judgement for the view, the Inspector and export. */
import type { VersionRecord } from "@/lib/lso/types";

/** Some of the shape the source shows was never published, so the copy is not the whole of it. */
export const lacksGeometry = (version: Pick<VersionRecord, "bodies">) => version.bodies.some((body) => body.geometry !== "ok");

export const lacksColours = (version: Pick<VersionRecord, "bodies">) => version.bodies.some((body) => body.appearance !== "ok");
