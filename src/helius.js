const axios = require('axios');
const dotenv = require('dotenv');

dotenv.config();

const API_KEY = process.env.HELIUS_API_KEY;
const BASE_URL = 'https://api.helius.xyz/v1';

async function getFundingSource(walletAddress) {
    try {
        const response = await axios.get(`${BASE_URL}/wallet/${walletAddress}/funded-by?api-key=${API_KEY}`);
        return response.data;
    } catch (error) {
        if (error.response && error.response.status === 404) {
            return null; // No funding found
        }
        console.error('Error fetching funding source:', error.message);
        return null;
    }
}

async function getIdentity(walletAddress) {
    try {
        const response = await axios.get(`${BASE_URL}/wallet/${walletAddress}/identity?api-key=${API_KEY}`);
        return response.data;
    } catch (error) {
        if (error.response && error.response.status === 404) {
            return null;
        }
        console.error('Error fetching identity:', error.message);
        return null;
    }
}

async function checkBundled(fundingData) {
    if (!fundingData) return false;

    const funderAddress = fundingData.funder;
    // If the funder is a known exchange, skip the bundled check
    if (fundingData.funderType === 'exchange' || fundingData.funderName) {
        return false;
    }

    const fundingTimestamp = fundingData.timestamp;

    if (!funderAddress || !fundingTimestamp) return false;

    // Bundle Detection Logic:
    // 1. Fetch funder's transaction history around the time of funding.
    // 2. Look for multiple outgoing transfers within a short window.

    try {
        // If the wallet is OLD, we might need pagination to find history around the time. 
        // Helius free plan has limits.
        // For now, let's just fetch the LATEST history. If the funding was recent (e.g. < 1 week), it might be there.
        // If we don't find the funding tx in the history, we can't reliably check for *simultaneous* clustering.

        // We fetch history of the FUNDER.
        const response = await axios.get(`${BASE_URL}/wallet/${funderAddress}/history?api-key=${API_KEY}&limit=100`);
        const transactions = response.data.data;

        if (!transactions || transactions.length === 0) return false;

        // Filter transactions around the funding timestamp (+/- 10 minutes)
        const timeWindow = 600; // 10 minutes in seconds
        const relevantTxs = transactions.filter(tx =>
            Math.abs(tx.timestamp - fundingTimestamp) <= timeWindow
        );

        // If we found transactions in that window, count unique recipients.
        // Ideally we parse the instructions to see *who* received SOL/tokens.
        // `balanceChanges` gives us some clues but doesn't explicit show the destination address easily without parsing instructions.
        // Helius Enhanced Transactions API (`/history`) returns parsed data which is good.
        // But specific "recipient" field is tricky unless it's a simple SOL transfer.

        // Actually, `checkBundled` can just rely on the heuristic: "Does the funder have > N transactions in M minutes?"
        // If yes, it's a high frequency funder (bot).

        if (relevantTxs.length > 5) {
            return true;
        }

        return false;

    } catch (error) {
        console.error('Error checking bundled status:', error.message);
        return false;
    }
}

async function getTokenTransfers(walletAddress, mint) {
    try {
        const response = await axios.get(`${BASE_URL}/wallet/${walletAddress}/transfers?api-key=${API_KEY}&limit=100`);
        const allTransfers = response.data.data;

        if (mint) {
            return allTransfers.filter(t => t.mint === mint);
        }

        return allTransfers;
    } catch (error) {
        console.error('Error fetching token transfers:', error.message);
        return [];
    }
}

async function checkTokenBundled(transfers, currentWallet, mint) {
    if (!transfers || transfers.length === 0) return { isBundled: false };

    // Filter for INCOMING transfers of the token (receiving the bundle).
    const incomingTransfers = transfers.filter(t => t.direction === 'in' && t.mint === mint);

    // Limit to analyze only the first N transfers to avoid hitting rate limits
    const transfersToAnalyze = incomingTransfers.slice(0, 5);

    for (const transfer of transfersToAnalyze) {
        const counterparty = transfer.counterparty;

        // Add a delay to avoid rate limits
        await new Promise(resolve => setTimeout(resolve, 500));

        // 1. Check if counterparty is a known exchange or DEX (skip)
        const identity = await getIdentity(counterparty);
        if (identity && (identity.type === 'exchange' || (identity.category && (identity.category.includes('DeFi') || identity.category.includes('Swap'))))) {
            continue;
        }

        // Add another delay before fetching transfers
        await new Promise(resolve => setTimeout(resolve, 500));

        // 2. Analyze counterparty's behavior for this token.
        // fetch transfers of the SENDER (counterparty)
        const senderTransfers = await getTokenTransfers(counterparty, mint);

        // Check if sender sent this token to MANY people around the same time
        // Outgoing transfers from the sender
        const senderOutgoing = senderTransfers.filter(t => t.direction === 'out' && t.mint === mint);

        // Filter around the time of the original transfer
        const timeWindow = 600;
        const relevantSenderTxs = senderOutgoing.filter(t =>
            Math.abs(t.timestamp - transfer.timestamp) <= timeWindow
        );

        // Count unique recipients
        const recipients = new Set(relevantSenderTxs.map(t => t.counterparty));

        if (recipients.size > 5) {
            return {
                isBundled: true,
                distributor: counterparty,
                recipientCount: recipients.size
            };
        }
    }

    return { isBundled: false };
}

module.exports = {
    getFundingSource,
    getIdentity,
    checkBundled,
    getTokenTransfers,
    checkTokenBundled
};
