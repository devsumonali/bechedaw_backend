import 'dotenv/config';
import { getMongoClient, requireDatabase } from '../config/database.ts';

/*
 * Registration only creates buyers and sellers. This is the one way to make an admin:
 *   npm run make-admin -- someone@example.com
 */
const email = process.argv[2]?.trim().toLowerCase();

try {
    if (!email) throw new Error('Add the email: npm run make-admin -- someone@example.com');
    const database = await requireDatabase();
    const result = await database
        .collection('users')
        .updateOne(
            { email, role: 'user', isBanned: { $ne: true } },
            { $set: { role: 'admin', updatedAt: new Date() }, $unset: { sellerStatus: '' } },
        );
    if (!result.matchedCount)
        throw new Error('No active buyer account uses this email. Register it with "Buy" first.');
    console.log(`${email} is now an admin.`);
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    await (await getMongoClient())?.close();
}
