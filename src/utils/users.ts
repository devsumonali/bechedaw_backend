import { ObjectId, type Document } from 'mongodb';

/*
 * Better Auth stores user ids as ObjectId, while every other collection refers to
 * a user by the string form of that id. These helpers are the only place where the
 * two representations meet.
 */
const isObjectId = (id: string) => /^[a-f\d]{24}$/i.test(id);

export const userFilter = (id: string): Document =>
    isObjectId(id) ? { _id: { $in: [new ObjectId(id), id] } } : { _id: id };

/** Joins the account referenced by a string id field and stores it as a single object. */
export const lookupUser = (localField: string, as: string, project: Document): Document[] => [
    {
        $lookup: {
            from: 'users',
            let: {
                userId: {
                    $convert: {
                        input: `$${localField}`,
                        to: 'objectId',
                        onError: `$${localField}`,
                        onNull: null,
                    },
                },
            },
            pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$userId'] } } }, { $project: project }],
            as,
        },
    },
    { $set: { [as]: { $first: `$${as}` } } },
];

/** Store name when the seller has one, otherwise the account name. */
export const storeName = (path: string) => ({
    $cond: [{ $gt: [`$${path}.businessName`, ''] }, `$${path}.businessName`, `$${path}.name`],
});
