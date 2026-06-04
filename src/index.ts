import 'dotenv/config';
import express from 'express';
import { validateSignature, messagingApi } from '@line/bot-sdk';
import { checkAllowedUserIds, isAllowed } from './uid-guard';
import { route } from './command-router';

const PORT = parseInt(process.env.PORT ?? '3000');
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET!;
const CHANNEL_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN!;
const MAX_LENGTH = 4000;

checkAllowedUserIds();

const client = new messagingApi.MessagingApiClient({ channelAccessToken: CHANNEL_TOKEN });
const app = express();

app.post('/webhook', express.raw({ type: '*/*' }), (req, res) => {
  const signature = req.headers['x-line-signature'];
  if (!signature || !validateSignature(req.body as Buffer, CHANNEL_SECRET, signature as string)) {
    res.sendStatus(400);
    return;
  }

  // Return 200 immediately — async mode
  res.sendStatus(200);

  const { events } = JSON.parse((req.body as Buffer).toString('utf8'));
  for (const event of events) {
    handleEvent(event).catch((err: Error) => console.error('[webhook] handleEvent error:', err.message));
  }
});

interface LineTextMessageEvent {
  type: string;
  replyToken: string;
  source: { userId?: string };
  message: { type: string; text: string };
}

async function handleEvent(event: LineTextMessageEvent) {
  if (event.type !== 'message' || event.message.type !== 'text') return;

  const userId = event.source?.userId;
  if (!userId || !isAllowed(userId)) return;

  const text = event.message.text;
  const replyToken = event.replyToken;

  await client.replyMessage({
    replyToken,
    messages: [{ type: 'text', text: '✅ 指令已受理，執行中...' }],
  });

  const result = await route(text);
  const output =
    result.length > MAX_LENGTH
      ? result.slice(0, MAX_LENGTH) + '\n...[輸出過長，已截斷]'
      : result;

  await client.pushMessage({
    to: userId,
    messages: [{ type: 'text', text: output }],
  });
}

app.listen(PORT, () => {
  console.log(`LINE webhook server listening on port ${PORT}`);
});
