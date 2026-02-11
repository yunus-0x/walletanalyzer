require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const helius = require('./helius');

const token = process.env.TELEGRAM_BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });

console.log('Bot is running...');

bot.onText(/\/start/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, 'Welcome! Send /analyze <wallet_address> [token_ca] to check wallet funding and bundled status.');
});

bot.onText(/\/analyze (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const input = match[1].trim().split(/\s+/);
    const walletAddress = input[0];
    const tokenCA = input.length > 1 ? input[1] : null;

    bot.sendMessage(chatId, `Analyzing wallet: ${walletAddress}${tokenCA ? ` with Token: ${tokenCA}` : ''}...`);

    try {
        const funding = await helius.getFundingSource(walletAddress);
        const identity = await helius.getIdentity(walletAddress);

        let message = `*Analysis for ${walletAddress.slice(0, 4)}...${walletAddress.slice(-4)}*\n\n`;

        // Funding Info
        if (funding) {
            const funderName = funding.funderName || 'Unknown Wallet';
            const funderType = funding.funderType ? `(${funding.funderType})` : '';
            const amount = funding.amount;
            const date = new Date(funding.timestamp * 1000).toLocaleString();

            message += `💰 *Funding Source:*\n`;
            message += `• Funder: [${funderName} ${funderType}](https://solscan.io/account/${funding.funder})\n`;
            message += `• Amount: ${amount} SOL\n`;
            message += `• Date: ${date}\n`;
            message += `• Transaction: [View on Orb](https://orbmarkets.io/tx/${funding.signature})\n\n`;

            // Check if bundled
            const isBundled = await helius.checkBundled(funding);
            if (isBundled) {
                message += `⚠️ *WARNING: SUSPICIOUS BUNDLE DETECTED* ⚠️\n`;
                message += `The funding source shows patterns of high-frequency distribution (likely a bot/script).\n\n`;
            }
        } else {
            message += `❓ *Funding Source:* Not found (Wallet might be very old or funded via internal transfer/bridges not tracked).\n\n`;
        }

        // Identity Info
        if (identity && identity.name) {
            message += `KV *Identity:*\n`;
            message += `• Name: ${identity.name}\n`;
            message += `• Category: ${identity.category}\n\n`;
        }

        // Token Analysis
        if (tokenCA) {
            message += `🪙 *Token Analysis (${tokenCA.slice(0, 4)}...${tokenCA.slice(-4)}):*\n`;

            const transfers = await helius.getTokenTransfers(walletAddress, tokenCA);

            if (transfers.length > 0) {
                message += `• Found ${transfers.length} transfers for this token.\n\n`;
                message += `*Recent Transfers:*\n`;

                // Show up to 5 recent transfers with links
                transfers.slice(0, 5).forEach((t, index) => {
                    const tDate = new Date(t.timestamp * 1000).toLocaleString();
                    const link = `https://orbmarkets.io/tx/${t.signature}`;
                    const transferType = t.direction === 'in' ? '⬅️ Received from' : '➡️ Sent to';
                    const counterparty = t.counterparty || 'Unknown';
                    message += `${index + 1}. ${transferType} \`${counterparty.slice(0, 4)}...${counterparty.slice(-4)}\` at ${tDate}\n   [View Transaction](${link})\n`;
                });
                message += `\n`;

                const analysis = await helius.checkTokenBundled(transfers, walletAddress, tokenCA);

                if (analysis.isBundled) {
                    message += `⚠️ *SUSPICIOUS TOKEN BUNDLE DETECTED* ⚠️\n`;
                    message += `Received from a high-frequency distributor: [${analysis.distributor}](https://solscan.io/account/${analysis.distributor})\n`;
                    message += `(Distributor sent to ${analysis.recipientCount} other wallets in a short window).\n`;
                } else {
                    message += `✅ No suspicious bundling detected for this token.\n`;
                }
            } else {
                message += `• No transfers found for this token.\n`;
            }
        }

        bot.sendMessage(chatId, message, { parse_mode: 'Markdown', disable_web_page_preview: true });

    } catch (error) {
        console.error(error);
        bot.sendMessage(chatId, 'An error occurred while analyzing the wallet. Please check if the address is valid.');
    }
});
