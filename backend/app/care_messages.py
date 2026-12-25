"""Transactional links between a family conversation and its MDT ticket."""

from __future__ import annotations

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import Alert, CareMessage, CareMessageLink, Device, Patient, User
from .timeutil import utc_now


def recent_window(query, model, page_size, before_id, *, anchors=None, row_id=lambda row: row.id):
    """Seek by the same timestamp and ID used to order a patient's scoped query."""
    if before_id is not None:
        index = anchors if anchors is not None else query
        anchor = index.with_entities(model.created_at, model.id).filter(model.id == before_id).first()
        if anchor is None:
            raise HTTPException(status_code=404, detail="列表位置已失效，请刷新")
        query = query.filter(or_(
            model.created_at < anchor.created_at,
            (model.created_at == anchor.created_at) & (model.id < anchor.id),
        ))
    window = query.order_by(model.created_at.desc(), model.id.desc()).limit(page_size + 1).all()
    rows = window[:page_size]
    return rows, row_id(rows[-1]) if len(window) > page_size else None


def _receipt(message: CareMessage, ticket: Alert, *, reply: bool, replayed: bool) -> dict:
    common = {
        "patient_id": message.patient_id, "message_id": message.id, "alert_id": ticket.id,
        "mdt_ticket_code": ticket.alert_code, "ticket_status": ticket.status,
        "workflow_stage": ticket.workflow_stage, "replayed": replayed,
    }
    if reply:
        return {**common, "replied": True, "synced_to_family_28": True}
    return {**common, "sent": True}


def exchange_message(
    db: Session, patient: Patient, sender: User, text: str, client_message_id: str | None, *,
    alert_id: int | None = None, close_ticket: bool = False, image_tag: str = "",
) -> dict:
    """Call only after authorizing the patient and, for replies, the specific ticket."""
    patient_id, sender_id = patient.id, sender.id
    reply = alert_id is not None

    def previous_receipt() -> dict | None:
        if client_message_id is None:
            return None
        previous = (
            db.query(CareMessageLink, CareMessage, Alert)
            .join(CareMessage, CareMessage.id == CareMessageLink.message_id)
            .join(Alert, Alert.id == CareMessageLink.alert_id)
            .filter(CareMessageLink.sender_user_id == sender_id,
                    CareMessageLink.client_message_id == client_message_id)
            .first()
        )
        if previous is None:
            return None
        link, message, ticket = previous
        if (message.patient_id != patient_id or ticket.patient_id != patient_id
                or link.is_reply != reply or (reply and ticket.id != alert_id)
                or link.close_ticket != close_ticket or message.content_text != text
                or message.image_tag != image_tag):
            raise HTTPException(status_code=409, detail="消息编号已用于其他提交，请先核对发送记录")
        return _receipt(message, ticket, reply=reply, replayed=True)

    replay = previous_receipt()
    if replay:
        return replay

    if reply:
        values = {"resolution_note": text}
        if close_ticket:
            values.update(status="RESOLVED", workflow_stage="CLOSED", resolved_at=utc_now())
        changed = db.execute(
            update(Alert).where(
                Alert.id == alert_id, Alert.patient_id == patient_id,
                Alert.status.in_(["PENDING", "CLAIMED"]), Alert.workflow_stage != "CLOSED",
            ).values(**values).execution_options(synchronize_session=False)
        ).rowcount
        if not changed:
            db.rollback()
            # A concurrent retry can observe the original successful close.
            replay = previous_receipt()
            if replay:
                return replay
            raise HTTPException(status_code=409, detail="工单状态已变化，请刷新后核对")
        ticket = db.query(Alert).filter_by(id=alert_id).populate_existing().with_for_update().one()
    else:
        device = db.query(Device.device_sn).filter_by(
            patient_id=patient_id, lifecycle_status="bound",
        ).order_by(Device.last_heartbeat_at.desc(), Device.id.desc()).first()
        ticket = Alert(
            alert_code=f"ALT-MSG-{uuid4().hex[:22].upper()}", patient_id=patient_id,
            device_sn=device.device_sn if device else "", alert_type="nurse_message", severity="info",
            title_family="留言已提交，等待医护回复",
            title_doctor=f"家属留言待回访（{patient.patient_code} · {image_tag or '居家照护咨询'}）",
            detail_text=text, status="PENDING", workflow_stage="WAIT_NURSE",
        )
        db.add(ticket)

    message = CareMessage(
        patient_id=patient_id, channel="nurse_chat", sender_role=sender.role,
        sender_name=sender.display_name, content_text=text, image_tag=image_tag,
    )
    db.add(message)
    try:
        db.flush()
        db.add(CareMessageLink(
            message_id=message.id, alert_id=ticket.id, sender_user_id=sender_id,
            client_message_id=client_message_id, is_reply=reply, close_ticket=close_ticket,
        ))
        result = _receipt(message, ticket, reply=reply, replayed=False)
        db.commit()
        return result
    except IntegrityError:
        # Roll back the whole transaction, including any losing ticket or close operation.
        db.rollback()
        replay = previous_receipt()
        if replay:
            return replay
        raise
