import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../prisma", () => ({
  prisma: {
    notificationPreference: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    stepSubmission: {
      findFirst: vi.fn(),
    },
    pushSubscription: {
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("./email", () => ({
  sendEmail: vi.fn(),
}));

vi.mock("./push", () => ({
  isPushEnabled: vi.fn(() => false),
  sendPush: vi.fn(),
}));

vi.mock("../config", () => ({
  config: {
    reminderNotificationHourLocal: 17,
    emailTransportConfigured: false,
  },
}));

import { hourlyReminderSweep } from "./scheduler";
import { prisma } from "../prisma";
import { isPushEnabled, sendPush } from "./push";

const mockFindMany = vi.mocked(prisma.notificationPreference.findMany);
const mockDeleteMany = vi.mocked(prisma.pushSubscription.deleteMany);
const mockFindFirst = vi.mocked(prisma.stepSubmission.findFirst);
const mockIsPushEnabled = vi.mocked(isPushEnabled);
const mockSendPush = vi.mocked(sendPush);

const FIXED_TIME = new Date("2025-01-15T17:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_TIME);
  vi.clearAllMocks();
  mockFindFirst.mockResolvedValue(null);
  vi.mocked(prisma.notificationPreference.update).mockResolvedValue({} as never);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

/** Build a minimal pref record for mocking. */
function buildPref(overrides: {
  userId?: string;
  pushSubscriptions?: {
    id: string;
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    createdAt: Date;
  }[];
  memberships?: {
    challenge: { id: string; name: string; locked: boolean; timezone: string; startDate: Date; endDate: Date };
  }[];
  lastDailyReminderSentAt?: Date | null;
}) {
  const userId = overrides.userId ?? "user-1";
  return {
    id: "pref-1",
    userId,
    dailyReminder: true,
    lastDailyReminderSentAt: overrides.lastDailyReminderSentAt ?? null,
    user: {
      id: userId,
      email: "a@example.com",
      name: null,
      passwordHash: null,
      role: "PARTICIPANT" as const,
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      pushSubscriptions: overrides.pushSubscriptions ?? [],
      memberships: overrides.memberships ?? [],
    },
  };
}

const activeChallenge = {
  id: "challenge-1",
  name: "January Challenge",
  locked: false,
  timezone: "UTC",
  startDate: new Date("2025-01-01"),
  endDate: new Date("2025-01-31"),
};

const defaultSub = {
  id: "sub-1",
  userId: "user-1",
  endpoint: "https://push.example.com/1",
  p256dh: "key1",
  auth: "auth1",
  createdAt: new Date(),
};

describe("hourlyReminderSweep", () => {
  it("completes when no users opted into reminders", async () => {
    mockFindMany.mockResolvedValue([]);

    await expect(hourlyReminderSweep()).resolves.toBeUndefined();

    expect(mockFindMany).toHaveBeenCalledOnce();
  });

  it("does not send push when user has no actionable challenges", async () => {
    mockIsPushEnabled.mockReturnValue(true);
    mockFindMany.mockResolvedValue([buildPref({ memberships: [] })] as never);

    await hourlyReminderSweep();

    expect(mockSendPush).not.toHaveBeenCalled();
  });

  it("sends push to users with an active challenge when push is enabled", async () => {
    mockIsPushEnabled.mockReturnValue(true);
    mockFindMany.mockResolvedValue([
      buildPref({
        pushSubscriptions: [defaultSub],
        memberships: [{ challenge: activeChallenge }],
      }),
    ] as never);
    mockSendPush.mockResolvedValue({ statusCode: 201 } as never);

    await hourlyReminderSweep();

    expect(mockSendPush).toHaveBeenCalledOnce();
    expect(mockSendPush).toHaveBeenCalledWith(
      { endpoint: "https://push.example.com/1", keys: { p256dh: "key1", auth: "auth1" } },
      expect.objectContaining({ title: "StepSprint" })
    );
  });

  it("removes stale subscriptions on 410", async () => {
    mockIsPushEnabled.mockReturnValue(true);
    mockFindMany.mockResolvedValue([
      buildPref({
        userId: "user-2",
        pushSubscriptions: [
          {
            ...defaultSub,
            id: "sub-2",
            userId: "user-2",
            endpoint: "https://push.example.com/stale",
          },
        ],
        memberships: [{ challenge: activeChallenge }],
      }),
    ] as never);
    mockSendPush.mockRejectedValue(Object.assign(new Error("Gone"), { statusCode: 410 }));
    mockDeleteMany.mockResolvedValue({ count: 1 } as never);

    await hourlyReminderSweep();

    expect(mockDeleteMany).toHaveBeenCalledWith({
      where: { endpoint: { in: ["https://push.example.com/stale"] } },
    });
  });

  it("skips push when user has no push subscriptions", async () => {
    mockIsPushEnabled.mockReturnValue(true);
    mockFindMany.mockResolvedValue([
      buildPref({
        pushSubscriptions: [],
        memberships: [{ challenge: activeChallenge }],
      }),
    ] as never);

    await hourlyReminderSweep();

    expect(mockSendPush).not.toHaveBeenCalled();
  });

  it("contacts streak-only users only when they logged steps yesterday", async () => {
    mockIsPushEnabled.mockReturnValue(true);
    const pref = {
      ...buildPref({ pushSubscriptions: [defaultSub], memberships: [{ challenge: activeChallenge }] }),
      dailyReminder: false,
      streakAtRiskReminder: true,
    };
    mockFindMany.mockResolvedValue([pref] as never);

    await hourlyReminderSweep();
    expect(mockSendPush).not.toHaveBeenCalled();

    // Nothing today, a submission yesterday.
    mockFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "s1" } as never);
    await hourlyReminderSweep();
    expect(mockSendPush).toHaveBeenCalledTimes(1);
  });
});
