import type { TailremoteRequirement } from "@lmcstools/core";

export function tailremoteRequirementsFromOutput(
  output: string,
): ReadonlyArray<TailremoteRequirement> {
  const normalized = output.toLowerCase();
  return [
    ...(normalized.includes("screen recording") ? (["screen-recording"] as const) : []),
    ...(normalized.includes("accessibility") ? (["accessibility"] as const) : []),
    ...(normalized.includes("magicdns") || normalized.includes("https certificates")
      ? (["tailscale-dns"] as const)
      : []),
  ];
}
