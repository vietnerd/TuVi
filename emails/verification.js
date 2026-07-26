'use strict';

const fs = require('fs');
const path = require('path');
const { fillTemplate } = require('./receipt');

// Email-verification email template. Same design as emails/receipt.js: the
// HTML body lives in verification.template.html so a Stripo export can
// replace it wholesale, and the file is read once at module load.
//
// verifyLink is produced by firebaseAuth.generateEmailVerificationLink() in
// backend/routes/emailVerification.js — server-generated, never user input.
const HTML_TEMPLATE = fs.readFileSync(path.join(__dirname, 'verification.template.html'), 'utf8');

function renderVerificationEmail({ verifyLink }) {
  const subject = 'Xác thực email của bạn — Tử Vi AI';

  const text = [
    'Bạn (hoặc ai đó) vừa dùng địa chỉ email này để xác thực tài khoản trên Tử Vi AI.',
    '',
    'Mở liên kết sau để hoàn tất xác thực:',
    verifyLink,
    '',
    'Nếu bạn không yêu cầu email này, bạn có thể bỏ qua nó — tài khoản của bạn sẽ không bị thay đổi.',
    '',
    'Điều khoản: https://tuviai.net/terms/',
    'Chính sách bảo mật: https://tuviai.net/privacy/',
    'Hỗ trợ: support@tuviai.net',
  ].join('\n');

  const html = fillTemplate(HTML_TEMPLATE, { VERIFY_LINK: verifyLink });

  return { subject, html, text };
}

module.exports = { renderVerificationEmail };
