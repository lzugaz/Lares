// Made-up chats for the App Store pictures: a household planning its weekend.
import type { MessageBlock } from "@lares/contracts";
import { pollUntil } from "@lares/core";
import { createDb, createThreadMessage } from "@lares/db";
import { ensureUser, rpc } from "./ios-screenshot-seed.js";

interface Chat {
  id: string;
  name: string;
  threadId: string;
}

interface StoreLine {
  /** A bot's name, or "you". */
  from: string;
  blocks: MessageBlock[];
  /** Days before today, then the time on the Simulator's clock. */
  day?: number;
  at: string;
}

const say = (from: string, at: string, text: string, day = 0): StoreLine => ({
  from,
  at,
  day,
  blocks: [{ kind: "text", text }],
});

const ASSISTANT = {
  name: "Wick",
  title: "Personal assistant",
  job: "Keeps the household on track.",
};

const BOTS = [
  { name: "Maple", title: "Trip planner", job: "Plans weekends and days out." },
  { name: "Juniper", title: "Home budget", job: "Keeps an eye on what we spend." },
  { name: "Pip", title: "Research", job: "Looks things up and compares them." },
  { name: "Clover", title: "Gatherings", job: "Organises parties and invitations." },
  { name: "Sunny", title: "Meals", job: "Plans dinners and the shopping list." },
  { name: "Bramble", title: "Garden", job: "Remembers when the plants need water." },
] as const;

const PLAN_TABLE: MessageBlock = {
  kind: "table",
  title: "Cabin weekend",
  columns: [
    { name: "day", label: "Day", format: "text" },
    { name: "plan", label: "Plan", format: "text" },
  ],
  rows: [
    ["Friday", "Leave at 5 pm"],
    ["Saturday", "Lake walk, games"],
    ["Sunday", "Home by 4 pm"],
  ],
};

const BUDGET_TABLE: MessageBlock = {
  kind: "table",
  title: "Weekend budget",
  columns: [
    { name: "item", label: "Item", format: "text" },
    { name: "plan", label: "Planned", format: "currency", currency: "USD", decimals: 0 },
    { name: "spent", label: "Spent", format: "currency", currency: "USD", decimals: 0 },
  ],
  rows: [
    ["Cabin, 2 nights", 240, 240],
    ["Food", 120, 96],
    ["Fuel", 60, 48],
    ["Boat hire", 40, 0],
    ["Treats", 30, 18],
  ],
  totals: [
    { column: "plan", op: "sum" },
    { column: "spent", op: "sum" },
  ],
};

export async function seedIosStoreFixture(input: {
  apiUrl: string;
  databaseUrl: string;
  email: string;
  password: string;
}) {
  const { apiUrl } = input;
  const { headers } = await ensureUser(apiUrl, input.email, input.password, "Sam");
  // Only the account's own assistant wears the assistant's character, so it is kept and renamed.
  const { botId: assistantId } = await rpc<{ botId: string | null }>(
    apiUrl,
    headers,
    "onboarding/firstBot",
  );
  for (const bot of await rpc<Chat[]>(apiUrl, headers, "bots/list")) {
    if (bot.id === assistantId) continue;
    await rpc(apiUrl, headers, "bots/remove", { botId: bot.id, deleteMemories: false });
  }
  const profile = (bot: typeof ASSISTANT) => ({
    name: bot.name,
    title: bot.title,
    description: bot.job,
    instructions: bot.job,
  });
  await rpc(apiUrl, headers, "bots/update", { botId: assistantId, ...profile(ASSISTANT) });
  const bots = new Map<string, Chat>();
  const assistant = (await rpc<Chat[]>(apiUrl, headers, "bots/list")).find(
    (bot) => bot.id === assistantId,
  );
  if (!assistant) throw new Error("The store account has no assistant");
  bots.set(ASSISTANT.name, assistant);
  for (const bot of BOTS) {
    bots.set(
      bot.name,
      await rpc<Chat>(apiUrl, headers, "bots/create", { ...profile(bot), notifyOnFinish: true }),
    );
  }
  const bot = (name: string) => {
    const found = bots.get(name);
    if (!found) throw new Error(`No store bot named ${name}`);
    return found;
  };
  const group = await rpc<Chat>(apiUrl, headers, "groups/create", {
    name: "Weekend trip",
    botIds: ["Maple", "Juniper", "Pip"].map((name) => bot(name).id),
  });
  const me = await rpc<{ userId: string; spaceId: string }>(apiUrl, headers, "me");

  const chats: { threadId: string; lines: StoreLine[] }[] = [
    {
      threadId: bot("Bramble").threadId,
      lines: [say("Bramble", "18:05", "Water the tomatoes tonight. No rain until Monday.", 1)],
    },
    {
      threadId: bot("Sunny").threadId,
      lines: [
        say("you", "17:20", "Easy dinners for this week, please.", 1),
        say("Sunny", "17:22", "Five dinners planned and the shopping list is ready.", 1),
      ],
    },
    {
      threadId: bot("Pip").threadId,
      lines: [
        say("you", "08:02", "Is there a bakery near the cabin?"),
        say("Pip", "08:05", "Yes, ten minutes on foot. It opens at 7 on Saturdays."),
        say("you", "08:06", "Perfect, thank you."),
      ],
    },
    {
      threadId: bot("Maple").threadId,
      lines: [
        say("you", "18:22", "The kids want water and the dog needs a long walk.", 1),
        say("Maple", "18:26", "Noted. I will look for somewhere with both.", 1),
        say("you", "18:30", "Any ideas for a day out with the dog?", 1),
        say("Maple", "18:34", "The lake cabin is free this weekend. Shall I plan it?", 1),
        say("you", "18:36", "Yes, I will send the details in the morning.", 1),
        say("you", "08:40", "Plan our weekend at the lake cabin. Two adults, two kids, one dog."),
        say("Maple", "08:47", "Done. I planned all three days, with a packing list and meals."),
        { from: "Maple", at: "08:47", blocks: [PLAN_TABLE] },
        say("you", "08:52", "This is great, thank you!"),
      ],
    },
    {
      threadId: bot("Juniper").threadId,
      lines: [
        say("you", "19:05", "Keep the whole weekend under $500, please.", 1),
        say("Juniper", "19:07", "Noted. I will track the cabin, food, fuel and extras.", 1),
        say("you", "09:10", "How is the weekend budget looking?"),
        say("Juniper", "09:12", "You are $88 under plan so far."),
        { from: "Juniper", at: "09:12", blocks: [BUDGET_TABLE] },
      ],
    },
    {
      threadId: group.threadId,
      lines: [
        say("you", "18:40", "We have the cabin this weekend. Ideas welcome.", 1),
        say("Maple", "18:45", "Friday supper there, Saturday outdoors, Sunday slow.", 1),
        say("Juniper", "18:48", "That leaves about $90 spare for Saturday.", 1),
        say("Pip", "18:52", "I will check the trails and the forecast tonight.", 1),
        say("you", "09:20", "Can you three sort out Saturday? Somewhere nice, not too pricey."),
        say("Pip", "09:24", "The north shore trail is flat, shaded and fine for dogs."),
        say("Maple", "09:28", "Then we walk at 10, picnic at the jetty, and boat after lunch."),
        say("Juniper", "09:33", "Boat hire is $40, which fits. I added it to the budget."),
        say("Maple", "09:36", "Saturday is set. I updated the plan."),
      ],
    },
    {
      threadId: bot("Wick").threadId,
      lines: [say("Wick", "09:38", "Good morning! The weekend is planned. Clover needs your OK.")],
    },
  ];

  const db = createDb(input.databaseUrl, { applicationName: "ios-store" });
  try {
    const write = async (threadId: string, line: StoreLine, runId?: string) => {
      const author = line.from === "you" ? undefined : bot(line.from);
      const message = await createThreadMessage(db.prisma, {
        threadId,
        role: author ? "bot" : "user",
        ...(author ? { botId: author.id } : { authorUserId: me.userId }),
        ...(runId ? { runId } : {}),
        blocks: line.blocks,
      });
      const [hours = 0, minutes = 0] = line.at.split(":").map(Number);
      const createdAt = new Date();
      createdAt.setDate(createdAt.getDate() - (line.day ?? 0));
      createdAt.setHours(hours, minutes, 0, 0);
      await db.prisma.message.update({ where: { id: message.id }, data: { createdAt } });
    };
    // The assistant greets a new account, which would be the newest thing on the list.
    const greeted = bot(ASSISTANT.name).threadId;
    await pollUntil(
      async () =>
        (await db.prisma.run.count({
          where: { threadId: greeted, status: { in: ["queued", "running"] } },
        })) === 0,
      { intervalMs: 500, timeoutMs: 120_000, waitingFor: "the assistant's greeting" },
    );
    await db.prisma.message.deleteMany({ where: { threadId: greeted } });
    for (const chat of chats) {
      for (const line of chat.lines) await write(chat.threadId, line);
    }

    // An approval only offers its buttons while a run waits for the answer.
    const clover = bot("Clover");
    for (const line of [
      say("you", "17:50", "Can we have people round on Saturday afternoon?", 1),
      say("Clover", "17:53", "Yes. The garden is free and the forecast is dry.", 1),
      say("you", "17:55", "Great. Draw up a guest list and a short invitation.", 1),
      say("Clover", "17:56", "I will have both ready in the morning.", 1),
    ]) {
      await write(clover.threadId, line);
    }
    await write(
      clover.threadId,
      say("you", "09:30", "Invite everyone to the garden party on Saturday."),
    );
    const owner = {
      spaceId: me.spaceId,
      userId: me.userId,
      botId: clover.id,
      threadId: clover.threadId,
    };
    const task = await db.prisma.task.create({
      data: { ...owner, prompt: "Send the invitations", status: "running" },
    });
    const run = await db.prisma.run.create({
      data: {
        ...owner,
        taskId: task.id,
        status: "waiting_input",
        trigger: "user",
        modelProvider: "scripted",
        modelId: "scripted",
        startedAt: new Date(),
      },
    });
    await write(
      clover.threadId,
      say("Clover", "09:31", "I wrote the invitation and made the list of 12 guests."),
      run.id,
    );
    await write(
      clover.threadId,
      {
        from: "Clover",
        at: "09:31",
        blocks: [
          {
            kind: "ask",
            approvalEffectId: "ios-store-invitations",
            text: "Send the invitation to all 12 guests?",
            detail: "Garden party, Saturday at 4 pm. Bring a chair if you like.",
            detailFormat: "text",
            actions: [
              { id: "allow", label: "Allow once" },
              { id: "deny", label: "Deny" },
            ],
          },
        ],
      },
      run.id,
    );
    return {
      taskBotId: bot("Maple").id,
      groupId: group.id,
      approvalBotId: clover.id,
      tableBotId: bot("Juniper").id,
    };
  } finally {
    await db.prisma.$disconnect();
    await db.pool.end();
  }
}
