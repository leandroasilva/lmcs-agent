import { describe, expect, it } from "@effect/vitest";
import { tailremoteRequirementsFromOutput } from "./tailremote.ts";

describe("tailremoteRequirementsFromOutput", () => {
  it("returns the permissions and Tailscale setup reported by the host", () => {
    expect(
      tailremoteRequirementsFromOutput(`
Action required:
  - Enable Screen Recording for TailRemote.
  - Enable Accessibility for TailRemote.
  - Enable MagicDNS and HTTPS Certificates in your Tailscale Admin Console.
`),
    ).toEqual(["screen-recording", "accessibility", "tailscale-dns"]);
  });

  it("returns no requirements when the host reports none", () => {
    expect(tailremoteRequirementsFromOutput("Status: Ready\nURL: https://host.example")).toEqual(
      [],
    );
  });
});
