import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../prisma";
import { config } from "../config";
import { sessionCookieOptions } from "../cookies";
import { logger } from "../logger";
import { normalizeEmail } from "../utils/email";
import { sendEmail } from "../services/email";
import { authRequired, roleRequired, AuthenticatedRequest } from "../middleware/auth";
import { Role } from "@prisma/client";

const router = Router();

const INVITE_EXPIRY = "7d";

/** How long a shareable challenge invite code stays valid (7 days). */
export const INVITE_CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Admin: create invite link for a challenge */
router.post("/", authRequired, roleRequired(Role.ADMIN), async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ challengeId: z.string(), email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "challengeId and email required" });
    return;
  }

  const challenge = await prisma.challenge.findUnique({ where: { id: parsed.data.challengeId } });
  if (!challenge) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }

  const email = normalizeEmail(parsed.data.email);
  const token = jwt.sign(
    {
      type: "invite",
      challengeId: parsed.data.challengeId,
      email,
    },
    config.jwtSecret,
    { expiresIn: INVITE_EXPIRY }
  );

  const baseUrl = config.appOrigin.replace(/\/$/, "");
  const inviteUrl = `${baseUrl}/invite?token=${token}`;

  let emailSent = false;
  try {
    await sendEmail({
      to: email,
      subject: `You're invited: ${challenge.name}`,
      text: `You've been invited to join the StepSprint challenge "${challenge.name}".\n\nOpen this link to accept (expires in 7 days):\n${inviteUrl}\n\nIf you did not expect this, you can ignore this email.`,
    });
    emailSent = config.emailTransportConfigured;
  } catch (err) {
    logger.warn({ err, challengeId: challenge.id }, "Invite email failed");
  }

  res.json({ inviteUrl, expiresIn: INVITE_EXPIRY, emailSent });
});

/** Public: accept invite (enrolls user and returns session) */
router.get("/accept", async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : undefined;
  if (!token) {
    res.status(400).json({ error: "token required" });
    return;
  }

  let payload: { type?: string; challengeId?: string; email?: string };
  try {
    payload = jwt.verify(token, config.jwtSecret) as { type?: string; challengeId?: string; email?: string };
  } catch {
    res.status(400).json({ error: "Invalid or expired invite" });
    return;
  }

  if (payload.type !== "invite" || !payload.challengeId || !payload.email) {
    res.status(400).json({ error: "Invalid invite" });
    return;
  }

  const user = await prisma.user.upsert({
    where: { email: normalizeEmail(payload.email) },
    update: { emailVerified: true },
    create: { email: normalizeEmail(payload.email), emailVerified: true },
  });

  await prisma.teamMember.upsert({
    where: {
      userId_challengeId: { userId: user.id, challengeId: payload.challengeId },
    },
    update: {},
    create: { userId: user.id, challengeId: payload.challengeId },
  });

  const challenge = await prisma.challenge.findUnique({
    where: { id: payload.challengeId },
    select: { name: true },
  });

  const sessionToken = jwt.sign(
    { sub: user.id, role: user.role, ver: user.tokenVersion },
    config.jwtSecret,
    { expiresIn: "30d" }
  );
  res.cookie(config.cookieName, sessionToken, sessionCookieOptions);

  res.json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    challengeId: payload.challengeId,
    challengeName: challenge?.name,
  });
});

/** Public: look up a shareable invite code (without enrolling). */
router.get("/:code", async (req, res) => {
  const challenge = await prisma.challenge.findUnique({
    where: { inviteCode: req.params.code },
    select: { id: true, name: true, inviteCodeExpiresAt: true },
  });
  if (!challenge) {
    res.status(404).json({ error: "Invite code not found" });
    return;
  }
  if (challenge.inviteCodeExpiresAt && challenge.inviteCodeExpiresAt < new Date()) {
    res.status(410).json({ error: "This invite code has expired" });
    return;
  }
  res.json({
    challengeId: challenge.id,
    challengeName: challenge.name,
    expiresAt: challenge.inviteCodeExpiresAt,
  });
});

export default router;
