import {
  NotificationsEndpointCheckForSend,
  NotificationsEndpointNormalize,
  NotificationsSubscriptionKeysNormalize,
} from "./NotificationsEndpoint";

describe("NotificationsEndpointNormalize", () => {
  it("should accept real push service URLs", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://updates.push.services.mozilla.com/wpush/v2/abc123",
      "https://web.push.apple.com/QGabc123",
      "https://push.example.com/subscription?id=1",
    ]) {
      expect(NotificationsEndpointNormalize(endpoint)).toBe(endpoint);
    }
  });

  it("should trim surrounding whitespace and keep the original URL", () => {
    expect(
      NotificationsEndpointNormalize("  https://push.example.com/a?b=c  "),
    ).toBe("https://push.example.com/a?b=c");
  });

  it("should accept public IP literals", () => {
    expect(NotificationsEndpointNormalize("https://8.8.8.8/push")).toBe(
      "https://8.8.8.8/push",
    );
    expect(
      NotificationsEndpointNormalize("https://[2001:4860:4860::8888]/push"),
    ).toBe("https://[2001:4860:4860::8888]/push");
  });

  it("should reject non-string, empty and malformed values", () => {
    for (const endpoint of [
      undefined,
      null,
      42,
      {},
      [],
      "",
      "   ",
      "not a url",
      "https://",
      `https://push.example.com/${"a".repeat(2100)}`,
    ]) {
      expect(NotificationsEndpointNormalize(endpoint)).toBeNull();
    }
  });

  it("should reject non-HTTPS schemes", () => {
    for (const endpoint of [
      "http://push.example.com/sub",
      "ftp://push.example.com/sub",
      "javascript:alert(1)",
      "ws://push.example.com/sub",
    ]) {
      expect(NotificationsEndpointNormalize(endpoint)).toBeNull();
    }
  });

  it("should reject credentials in the URL", () => {
    expect(
      NotificationsEndpointNormalize("https://user:pass@push.example.com/a"),
    ).toBeNull();
    expect(
      NotificationsEndpointNormalize("https://user@push.example.com/a"),
    ).toBeNull();
  });

  it("should reject local and internal hostnames", () => {
    for (const endpoint of [
      "https://localhost/push",
      "https://LOCALHOST/push",
      "https://api.localhost/push",
      "https://printer.local/push",
      "https://metadata.internal/push",
    ]) {
      expect(NotificationsEndpointNormalize(endpoint)).toBeNull();
    }
  });

  it("should accept a public FQDN with a trailing dot", () => {
    const endpoint = "https://push.example.com./a";
    expect(NotificationsEndpointNormalize(endpoint)).toBe(endpoint);
  });

  it("should reject private and reserved IPv4 literals", () => {
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "127.0.0.1",
      "127.1.2.3",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.19.255.255",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ]) {
      expect(NotificationsEndpointNormalize(`https://${ip}/push`)).toBeNull();
    }
  });

  it("should reject loopback, private and mapped IPv6 literals", () => {
    for (const ip of [
      "[::]",
      "[::1]",
      "[fc00::1]",
      "[fd12:3456::1]",
      "[fe80::1]",
      "[ff02::1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:7f00:1]",
      "[::ffff:10.0.0.1]",
      "[::ffff:a00:1]",
    ]) {
      expect(NotificationsEndpointNormalize(`https://${ip}/push`)).toBeNull();
    }
  });

  it("should accept an IPv4-mapped public address", () => {
    expect(
      NotificationsEndpointNormalize("https://[::ffff:8.8.8.8]/push"),
    ).toBe("https://[::ffff:8.8.8.8]/push");
  });
});

describe("NotificationsEndpointCheckForSend", () => {
  const lookupReturning =
    (addresses: { address: string; family: number }[]) =>
    async () =>
      addresses;

  it("should reject a hostname resolving to a private IPv4 address", async () => {
    const lookup = jest.fn(lookupReturning([{ address: "10.0.0.5", family: 4 }]));
    await expect(
      NotificationsEndpointCheckForSend("https://rebind.example/u1", lookup),
    ).resolves.toEqual({ ok: false, reason: "blocked" });
    expect(lookup).toHaveBeenCalledWith("rebind.example");
  });

  it("should reject hostnames resolving to loopback and link-local addresses", async () => {
    for (const address of ["127.0.0.1", "::1", "fe80::1"]) {
      const lookup = jest.fn(
        lookupReturning([{ address, family: address.includes(":") ? 6 : 4 }]),
      );
      await expect(
        NotificationsEndpointCheckForSend("https://rebind.example/u1", lookup),
      ).resolves.toEqual({ ok: false, reason: "blocked" });
    }
  });

  it("should reject when any resolved address is private", async () => {
    const lookup = jest.fn(
      lookupReturning([
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ]),
    );
    await expect(
      NotificationsEndpointCheckForSend("https://rebind.example/u1", lookup),
    ).resolves.toEqual({ ok: false, reason: "blocked" });
  });

  it("should accept a hostname resolving only to public addresses", async () => {
    const lookup = jest.fn(
      lookupReturning([{ address: "93.184.216.34", family: 4 }]),
    );
    await expect(
      NotificationsEndpointCheckForSend("https://push.example/u1", lookup),
    ).resolves.toEqual({ ok: true, addresses: ["93.184.216.34"] });
  });

  it("should report an unresolved hostname without deleting it", async () => {
    const throwing = jest.fn(async () => {
      throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    });
    await expect(
      NotificationsEndpointCheckForSend("https://rebind.example/u1", throwing),
    ).resolves.toEqual({ ok: false, reason: "unresolved" });

    const empty = jest.fn(async () => []);
    await expect(
      NotificationsEndpointCheckForSend("https://rebind.example/u1", empty),
    ).resolves.toEqual({ ok: false, reason: "unresolved" });
  });

  it("should reject invalid endpoints without calling the resolver", async () => {
    const lookup = jest.fn();
    for (const endpoint of [
      "http://push.example/u1",
      "not a url",
      "https://localhost/u1",
    ]) {
      await expect(
        NotificationsEndpointCheckForSend(endpoint, lookup),
      ).resolves.toEqual({ ok: false, reason: "invalid" });
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it("should check IP literals without calling the resolver", async () => {
    const lookup = jest.fn();
    await expect(
      NotificationsEndpointCheckForSend("https://8.8.8.8/push", lookup),
    ).resolves.toEqual({ ok: true, addresses: ["8.8.8.8"] });
    // A private literal is already rejected by the shape check
    await expect(
      NotificationsEndpointCheckForSend("https://10.0.0.5/push", lookup),
    ).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("NotificationsSubscriptionKeysNormalize", () => {
  const realistic = {
    p256dh: "B".repeat(87),
    auth: "A".repeat(22),
  };

  it("should accept realistic unpadded base64url keys", () => {
    expect(NotificationsSubscriptionKeysNormalize(realistic)).toEqual(realistic);
  });

  it("should reject oversized keys", () => {
    expect(
      NotificationsSubscriptionKeysNormalize({
        p256dh: "a".repeat(129),
        auth: "a".repeat(22),
      }),
    ).toBeNull();
    expect(
      NotificationsSubscriptionKeysNormalize({
        p256dh: "a".repeat(87),
        auth: "a".repeat(65),
      }),
    ).toBeNull();
  });

  it("should reject non-string and missing keys", () => {
    for (const value of [
      undefined,
      null,
      42,
      "keys",
      [],
      {},
      { p256dh: "a" },
      { auth: "a" },
      { p256dh: 42, auth: "a" },
      { p256dh: "a", auth: null },
      { p256dh: "", auth: "a" },
    ]) {
      expect(NotificationsSubscriptionKeysNormalize(value)).toBeNull();
    }
  });

  it("should reject non-base64url characters", () => {
    for (const p256dh of ["abc+def", "abc/def", "abc=def", "abc def", "abc.def"]) {
      expect(
        NotificationsSubscriptionKeysNormalize({ p256dh, auth: "auth" }),
      ).toBeNull();
    }
  });
});
