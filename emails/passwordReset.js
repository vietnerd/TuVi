'use strict';

const fs = require('fs');
const path = require('path');
const { fillTemplate } = require('./receipt');

const HTML_TEMPLATE = fs.readFileSync(path.join(__dirname, 'passwordReset.template.html'), 'utf8');

function renderPasswordResetEmail({ resetLink }) {
  const subject = 'Đặt lại mật khẩu — Tử Vi AI';
  const text = [
    'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Tử Vi AI của bạn.',
    '',
    'Mở liên kết sau để chọn mật khẩu mới:',
    resetLink,
    '',
    'Nếu bạn không yêu cầu thay đổi này, hãy bỏ qua email. Mật khẩu hiện tại của bạn vẫn được giữ nguyên.',
    '',
    'Điều khoản: https://tuviai.net/terms/',
    'Chính sách bảo mật: https://tuviai.net/privacy/',
    'Hỗ trợ: support@tuviai.net',
  ].join('\n');

  return { subject, html: fillTemplate(HTML_TEMPLATE, { RESET_LINK: resetLink }), text };
}

module.exports = { renderPasswordResetEmail };
