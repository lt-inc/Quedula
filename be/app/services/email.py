import logging
import ssl
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart

import aiosmtplib
from email.utils import formatdate, make_msgid

from app.config import settings

logger = logging.getLogger(__name__)


async def send_password_reset_email(to_email: str, reset_url: str) -> None:
    """Send password reset email via SMTP."""
    msg = MIMEMultipart("alternative")
    msg["From"] = f"Quedula <{settings.smtp_from_email}>"
    msg["To"] = to_email
    msg["Subject"] = "Reset your Quedula password"
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain="legendary-trio.me")

    text_body = f"""Hi,

You requested a password reset for your Quedula account.

Click the link below to set a new password (valid for 15 minutes):

{reset_url}

If you didn't request this, you can safely ignore this email.

— Quedula Team
"""

    html_body = f"""<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background-color:#1a1d23;font-family:Inter,system-ui,sans-serif;">
  <div style="max-width:480px;margin:40px auto;padding:32px;background-color:#21242b;border:1px solid rgba(178,182,189,0.12);border-radius:12px;">
    <div style="text-align:center;margin-bottom:24px;">
      <span style="display:inline-block;width:32px;height:32px;background-color:#1060ff;border-radius:6px;line-height:32px;text-align:center;">
        <span style="color:white;font-weight:bold;">Q</span>
      </span>
      <span style="color:#e0e2e7;font-size:16px;font-weight:600;margin-left:8px;vertical-align:middle;">Quedula</span>
    </div>
    <h2 style="color:#e0e2e7;font-size:18px;font-weight:600;margin:0 0 12px;">Reset your password</h2>
    <p style="color:#9298a3;font-size:14px;line-height:1.6;margin:0 0 24px;">
      You requested a password reset. Click the button below to set a new password.
      This link is valid for 15 minutes.
    </p>
    <div style="text-align:center;margin-bottom:24px;">
      <a href="{reset_url}"
         style="display:inline-block;padding:12px 28px;background-color:#1060ff;color:white;
                text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
        Reset Password
      </a>
    </div>
    <p style="color:#656a76;font-size:12px;line-height:1.5;margin:0;">
      If you didn't request this, you can safely ignore this email.
      Your password won't change until you click the link above.
    </p>
    <hr style="border:none;border-top:1px solid rgba(178,182,189,0.12);margin:24px 0 16px;">
    <p style="color:#404450;font-size:11px;text-align:center;margin:0;">
      &copy; 2026 Quedula. All rights reserved.
    </p>
  </div>
</body>
</html>"""

    msg.attach(MIMEText(text_body, "plain"))
    msg.attach(MIMEText(html_body, "html"))

    try:
        tls_context = ssl.create_default_context()
        tls_context.check_hostname = False
        tls_context.verify_mode = ssl.CERT_NONE

        smtp = aiosmtplib.SMTP(
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            start_tls=settings.smtp_use_tls,
            tls_context=tls_context,
        )
        await smtp.connect()
        if settings.smtp_username and settings.smtp_password:
            await smtp.login(settings.smtp_username, settings.smtp_password)
        await smtp.send_message(msg)
        await smtp.quit()
        logger.info("Password reset email sent to %s", to_email)
    except Exception:
        logger.exception("Failed to send password reset email to %s", to_email)
        raise


async def send_verification_email(to_email: str, verify_url: str) -> None:
    """Send email verification link after registration."""
    msg = MIMEMultipart("alternative")
    msg["From"] = f"Quedula <{settings.smtp_from_email}>"
    msg["To"] = to_email
    msg["Subject"] = "Verify your Quedula email"
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain="legendary-trio.me")

    text_body = f"""Welcome to Quedula!

Please verify your email address by clicking the link below:

{verify_url}

This link is valid for 24 hours.

If you didn't create an account, you can safely ignore this email.

— Quedula Team
"""

    html_body = f"""<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background-color:#1a1d23;font-family:Inter,system-ui,sans-serif;">
  <div style="max-width:480px;margin:40px auto;padding:32px;background-color:#21242b;border:1px solid rgba(178,182,189,0.12);border-radius:12px;">
    <div style="text-align:center;margin-bottom:24px;">
      <span style="display:inline-block;width:32px;height:32px;background-color:#1060ff;border-radius:6px;line-height:32px;text-align:center;">
        <span style="color:white;font-weight:bold;">Q</span>
      </span>
      <span style="color:#e0e2e7;font-size:16px;font-weight:600;margin-left:8px;vertical-align:middle;">Quedula</span>
    </div>
    <h2 style="color:#e0e2e7;font-size:18px;font-weight:600;margin:0 0 12px;">Verify your email</h2>
    <p style="color:#9298a3;font-size:14px;line-height:1.6;margin:0 0 24px;">
      Welcome to Quedula! Please confirm your email address to get started.
    </p>
    <div style="text-align:center;margin-bottom:24px;">
      <a href="{verify_url}"
         style="display:inline-block;padding:12px 28px;background-color:#1060ff;color:white;
                text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
        Verify Email
      </a>
    </div>
    <p style="color:#656a76;font-size:12px;line-height:1.5;margin:0;">
      This link is valid for 24 hours. If you didn't create this account, ignore this email.
    </p>
    <hr style="border:none;border-top:1px solid rgba(178,182,189,0.12);margin:24px 0 16px;">
    <p style="color:#404450;font-size:11px;text-align:center;margin:0;">
      &copy; 2026 Quedula. All rights reserved.
    </p>
  </div>
</body>
</html>"""

    msg.attach(MIMEText(text_body, "plain"))
    msg.attach(MIMEText(html_body, "html"))

    try:
        tls_context = ssl.create_default_context()
        tls_context.check_hostname = False
        tls_context.verify_mode = ssl.CERT_NONE

        smtp = aiosmtplib.SMTP(
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            start_tls=settings.smtp_use_tls,
            tls_context=tls_context,
        )
        await smtp.connect()
        if settings.smtp_username and settings.smtp_password:
            await smtp.login(settings.smtp_username, settings.smtp_password)
        await smtp.send_message(msg)
        await smtp.quit()
        logger.info("Verification email sent to %s", to_email)
    except Exception:
        logger.exception("Failed to send verification email to %s", to_email)
        raise
