        pos = cur["position"] if cur else 0
        message = rows[pos % len(rows)]["text"]
        c.execute("UPDATE motivation_cursor SET position=%s WHERE id=1", ((pos+1) % len(rows),))
        c.execute("""INSERT INTO daily_motivation_content(send_date,text) VALUES(%s,%s)
        ON CONFLICT(send_date) DO NOTHING""", (send_date, message))
        saved = c.execute("SELECT text FROM daily_motivation_content WHERE send_date=%s",
                          (send_date,)).fetchone()
        return saved["text"] if saved else message


def was_sent_today(chat_id, kind):
    today = now_tehran().date().isoformat()
    with connect() as c:
        r = c.execute("SELECT 1 FROM daily_sends WHERE chat_id=%s AND send_date=%s AND kind=%s",
                      (chat_id, today, kind)).fetchone()
    return r is not None


def mark_sent_today(chat_id, kind):
    today = now_tehran().date().isoformat()
    with connect() as c:
        c.execute("""INSERT INTO daily_sends(chat_id,send_date,kind) VALUES(%s,%s,%s)
        ON CONFLICT(chat_id,send_date,kind) DO NOTHING""", (chat_id, today, kind))


def get_approved_users():
    with connect() as c:
        return c.execute("SELECT chat_id,grade,field,user_type FROM users WHERE is_blocked=0").fetchall()


def add_referral(inviter_id, invitee_id):
    if inviter_id == invitee_id:
        return
    with connect() as c:
        c.execute("""INSERT INTO referrals(inviter_id,invitee_id,purchased,created_at)
        VALUES(%s,%s,0,%s) ON CONFLICT(invitee_id) DO NOTHING""",
        (inviter_id, invitee_id, now_tehran().isoformat()))


def mark_referral_purchased(invitee_id):
    with connect() as c:
        c.execute("UPDATE referrals SET purchased=1 WHERE invitee_id=%s", (invitee_id,))


def get_referral_stats(inviter_id):
    with connect() as c:
        r = c.execute("""SELECT COUNT(*) AS invited,COALESCE(SUM(purchased),0) AS bought
        FROM referrals WHERE inviter_id=%s""", (inviter_id,)).fetchone()
    from config import REFERRAL_BONUS
    return r["invited"], r["bought"], r["bought"] * REFERRAL_BONUS


def add_withdrawal(chat_id, amount, card):
    with connect() as c:
        c.execute("""INSERT INTO withdrawals(chat_id,amount,card_number,status,created_at)
        VALUES(%s,%s,%s,'pending',%s)""", (chat_id, amount, card, now_tehran().isoformat()))


def get_pending_withdrawals():
    with connect() as c:
        return c.execute("""SELECT w.id,w.chat_id,w.amount,w.card_number,u.first_name
        FROM withdrawals w LEFT JOIN users u ON u.chat_id=w.chat_id WHERE w.status='pending'""").fetchall()


def set_withdrawal_status(wid, status):
    with connect() as c:
        c.execute("UPDATE withdrawals SET status=%s,reviewed_at=%s WHERE id=%s",
                  (status, now_tehran().isoformat(), wid))


def get_withdrawn_total(chat_id):
    with connect() as c:
        r = c.execute("""SELECT COALESCE(SUM(amount),0) AS total FROM withdrawals
        WHERE chat_id=%s AND status='approved'""", (chat_id,)).fetchone()
    return r["total"]


def get_pending_withdrawal_total(chat_id):
    with connect() as c:
        r = c.execute("""SELECT COALESCE(SUM(amount),0) AS total FROM withdrawals
        WHERE chat_id=%s AND status='pending'""", (chat_id,)).fetchone()
    return r["total"]


def get_setting(key, default=""):
    with connect() as c:
        r = c.execute("SELECT value FROM bot_settings WHERE key=%s", (key,)).fetchone()
    return r["value"] if r else default


def set_setting(key, value):
    with connect() as c:
        c.execute("""INSERT INTO bot_settings(key,value) VALUES(%s,%s)
        ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value""", (key, str(value)))
