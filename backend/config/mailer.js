
const nodemailer = require('nodemailer');

let transporter;

const setupTransporter = async () => {
  if (transporter) return transporter;

  try {
    const emailPort = Number(process.env.EMAIL_PORT);

    if (!process.env.EMAIL_HOST || !emailPort ||
        !process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw new Error('Email configuration is incomplete. Check EMAIL_HOST, EMAIL_PORT, EMAIL_USER and EMAIL_PASS.');
    }

    transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port: emailPort,
      secure: Number(process.env.EMAIL_PORT) === 465,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    await transporter.verify();

    console.log('Mail transporter is ready to send emails.');

    return transporter;

  } catch (error) {
    console.error('Error setting up mail transporter:', error);
    transporter = undefined;
    return null;
  }
};

const sendEmail = async ({ to, subject, text, html }) => {
  if (!transporter) {
    await setupTransporter();
  }

  if (!transporter) {
    throw new Error('Email transporter is unavailable. Check SMTP configuration.');
  }

  try {
    const info = await transporter.sendMail({
      from: `"PFM Dashboard" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      text,
      html,
    });

    console.log('Message sent:', info.messageId);

    if (process.env.EMAIL_HOST === 'smtp.ethereal.email') {
      console.log('Preview URL:', nodemailer.getTestMessageUrl(info));
    }

    return info;

  } catch (error) {
    console.error('Error sending email:', error);
    throw error;
  }
};

module.exports = { setupTransporter, sendEmail };
