import assert from "node:assert/strict"
import test from "node:test"
import {
  canReplyToTicket,
  fetchTicketMessages,
  replyMdtTicket,
  ticketStage,
} from "./clinical-data.ts"

test("the clinician cannot reply to a resolved, closed or unknown task", () => {
  const open = { workflowStage: "WAIT_NURSE", status: "PENDING" }
  assert(canReplyToTicket(open))
  assert(canReplyToTicket({ ...open, status: "CLAIMED" }))
  assert(!canReplyToTicket({ ...open, workflowStage: "CLOSED" }))
  for (const status of ["RESOLVED", "ARTIFACT_DISMISSED", ""]) {
    assert(!canReplyToTicket({ ...open, status }))
  }
  assert.equal(ticketStage({ ...open, status: "RESOLVED" }).label, "已处理")
})

test("conversation pages require matching IDs, unique messages and an in-page cursor", async () => {
  const original = globalThis.fetch
  const msg = {
    message_id: 7,
    content_text: "联调",
    sender_role: "nurse",
    is_reply: true,
    created_at_iso: "2028-02-29T16:30:00Z",
    sender_name: "不显示",
  }
  const history = {
    patient_id: 3,
    alert_id: 4,
    ticket_status: "PENDING",
    workflow_stage: "WAIT_NURSE",
    next_before_message_id: 7,
    messages: [msg],
  }
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(
        url,
        "/api/v1/hospital/mdt-tickets/4/messages?before_message_id=9"
      )
      assert.equal(init?.cache, "no-store")
      return Response.json(history)
    }
    const page = await fetchTicketMessages("test", 3, 4, 9)
    assert.deepEqual(page?.messages, [
      {
        id: 7,
        content: "联调",
        role: "nurse",
        isReply: true,
        createdAt: "2028-03-01 00:30",
      },
    ])
    for (const change of [
      { patient_id: 8 },
      { alert_id: 8 },
      { messages: [msg, msg] },
      { next_before_message_id: 8 },
      { messages: [{ ...msg, is_reply: "false" }] },
    ]) {
      globalThis.fetch = async () => Response.json({ ...history, ...change })
      await assert.rejects(fetchTicketMessages("test", 3, 4), /不一致/)
    }
    globalThis.fetch = async () =>
      Response.json({ detail: "Not Found" }, { status: 404 })
    assert.equal(await fetchTicketMessages("test", 3, 4), null)
    await assert.rejects(fetchTicketMessages("test", 3, 4, 9))
  } finally {
    globalThis.fetch = original
  }
})

test("a reply needs a message ID and a receipt for this patient and task", async () => {
  const original = globalThis.fetch
  const sent = {
    patient_id: 3,
    client_message_id: "test-retry",
    reply_text: "联调",
    close_ticket: true,
  }
  const receipt = {
    patient_id: 3,
    alert_id: 4,
    message_id: 19,
    replayed: false,
    replied: true,
    synced_to_family_28: true,
    ticket_status: "RESOLVED",
    workflow_stage: "CLOSED",
  }
  try {
    globalThis.fetch = async (_, options) => {
      assert.deepEqual(JSON.parse(String(options?.body)), sent)
      return Response.json(receipt)
    }
    assert((await replyMdtTicket("test", 4, sent)).replied)
    globalThis.fetch = async () => Response.json({ ...receipt, replayed: true })
    assert((await replyMdtTicket("test", 4, sent)).replied)
    for (const bad of [
      { message_id: undefined },
      { patient_id: undefined },
      { alert_id: undefined },
      { message_id: 0 },
      { replayed: "true" },
      { replied: false },
      { synced_to_family_28: false },
      { patient_id: 6 },
      { alert_id: 6 },
      { workflow_stage: "WAIT_NURSE" },
    ]) {
      globalThis.fetch = async () => Response.json({ ...receipt, ...bad })
      await assert.rejects(replyMdtTicket("test", 4, sent), /确认发送结果/)
    }
  } finally {
    globalThis.fetch = original
  }
})
