import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

/** Sign files with matching options together instead of spawning codesign for each file. */
export default async function sign(options: SignOptions): Promise<void> {
  const pinnedIdentity = process.env.CSC_NAME?.trim();
  await signApplication({
    ...options,
    ...(pinnedIdentity ? { identity: pinnedIdentity } : {}),
    batchCodesignCalls: true,
  });
}
