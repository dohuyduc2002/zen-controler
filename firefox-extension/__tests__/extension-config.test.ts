import {
  parsePortsString,
  getConfig,
  getPorts,
  DEFAULT_WS_PORT,
} from "../extension-config";

describe("extension-config ports management", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("parsePortsString", () => {
    it("should parse a single port", () => {
      expect(parsePortsString("8089")).toEqual([8089]);
    });

    it("should parse comma-separated ports", () => {
      expect(parsePortsString("8089, 8090, 8091")).toEqual([8089, 8090, 8091]);
    });

    it("should parse a port range", () => {
      expect(parsePortsString("8089-8093")).toEqual([8089, 8090, 8091, 8092, 8093]);
    });

    it("should parse mixed comma-separated ports and ranges", () => {
      expect(parsePortsString("8080, 8089-8091, 9000")).toEqual([8080, 8089, 8090, 8091, 9000]);
    });

    it("should deduplicate ports", () => {
      expect(parsePortsString("8089, 8089-8091, 8090")).toEqual([8089, 8090, 8091]);
    });

    it("should throw an error for empty input", () => {
      expect(() => parsePortsString("")).toThrow("At least one port must be specified");
      expect(() => parsePortsString("   ")).toThrow("At least one port must be specified");
    });

    it("should throw an error for invalid port numbers", () => {
      expect(() => parsePortsString("not-a-port")).toThrow("Invalid port number");
      expect(() => parsePortsString("70000")).toThrow("Ports must be between 1 and 65535");
      expect(() => parsePortsString("0")).toThrow("Ports must be between 1 and 65535");
    });

    it("should throw an error for invalid port ranges", () => {
      expect(() => parsePortsString("8090-8080")).toThrow("Invalid port range");
      expect(() => parsePortsString("1-1000")).toThrow("Port range too large");
    });
  });

  describe("getConfig and getPorts default behavior", () => {
    it("should return DEFAULT_WS_PORT in ports array if ports is not set", async () => {
      (browser.storage.local.get as jest.Mock).mockResolvedValue({
        config: { secret: "test-secret" },
      });

      const config = await getConfig();
      expect(config.ports).toEqual([DEFAULT_WS_PORT]);
    });

    it("should preserve custom configured ports", async () => {
      const customPorts = [9000];
      (browser.storage.local.get as jest.Mock).mockResolvedValue({
        config: { secret: "test-secret", ports: customPorts },
      });

      const config = await getConfig();
      expect(config.ports).toEqual(customPorts);
    });

    it("should getPorts correctly", async () => {
      (browser.storage.local.get as jest.Mock).mockResolvedValue({
        config: { secret: "test-secret", ports: [8089] },
      });

      const ports = await getPorts();
      expect(ports).toEqual([8089]);
    });
  });
});
