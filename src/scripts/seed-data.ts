/** Demo accounts for reviewers. Change the shared password with the DEMO_PASSWORD variable. */
export const demoPassword = process.env.DEMO_PASSWORD?.trim() || 'Bechedaw123';

export const demoAccounts = [
    { key: 'admin', name: 'Bechedaw Admin', email: 'admin@bechedaw.demo', role: 'admin' },
    {
        key: 'seller',
        name: 'Farhan Chowdhury',
        email: 'seller@bechedaw.demo',
        role: 'seller',
        phone: '01711000001',
        address: 'Dhanmondi, Dhaka',
        businessName: 'Second Story Dhaka',
        businessDescription:
            'Carefully inspected phones, cameras, and furniture from homes across Dhaka.',
    },
    {
        key: 'seller2',
        name: 'Rumana Haque',
        email: 'seller2@bechedaw.demo',
        role: 'seller',
        phone: '01811000002',
        address: 'Nasirabad, Chattogram',
        businessName: 'Port City Preloved',
        businessDescription:
            'Bicycles, books, clothing, and appliances with an honest description of every mark.',
    },
    {
        key: 'user',
        name: 'Nadia Rahman',
        email: 'user@bechedaw.demo',
        role: 'user',
        phone: '01911000003',
        address: 'Mirpur, Dhaka',
    },
    {
        key: 'applicant',
        name: 'Tanvir Ahmed',
        email: 'applicant@bechedaw.demo',
        role: 'user',
        phone: '01611000004',
        address: 'Zindabazar, Sylhet',
    },
] as const;

const art = (number: number) => `/images/home/image_${number}.webp`;

export const demoCategories = [
    { name: 'Electronics', image: art(3), description: 'Phones, cameras, audio, and accessories.' },
    { name: 'Furniture', image: art(4), description: 'Desks, chairs, shelves, and lighting.' },
    { name: 'Vehicles', image: art(5), description: 'Bicycles and everyday city transport.' },
    { name: 'Books', image: art(6), description: 'Fiction, non-fiction, and study books.' },
    { name: 'Fashion', image: art(7), description: 'Bags, watches, and quality clothing.' },
    {
        name: 'Home Appliances',
        image: art(8),
        description: 'Washing machines, coffee makers, and kitchen helpers.',
    },
];

type DemoListing = {
    title: string;
    description: string;
    category: string;
    price: number;
    condition: 'new' | 'like-new' | 'used' | 'refurbished';
    location: string;
    images: string[];
    seller: 'seller' | 'seller2';
    status?: 'pending';
    isFeatured?: boolean;
    views: number;
};
const item = (
    seller: DemoListing['seller'],
    category: string,
    title: string,
    price: number,
    condition: DemoListing['condition'],
    location: string,
    images: number[],
    views: number,
    description: string,
    extra: Partial<DemoListing> = {},
): DemoListing => ({
    seller,
    category,
    title,
    price,
    condition,
    location,
    images: images.map(art),
    views,
    description,
    ...extra,
});
const featured = { isFeatured: true };

export const demoListings: DemoListing[] = [
    item('seller', 'Electronics', 'iPhone 13 Pro 128GB, Graphite', 68500, 'like-new', 'Dhanmondi, Dhaka', [9, 3], 214, 'Used with a case since the first day. Battery health is 89% and Face ID works well. Comes with the original box and a new cable.', featured),
    item('seller', 'Electronics', 'iPhone 11 64GB, Black', 28500, 'used', 'Mirpur, Dhaka', [9], 187, 'A dependable used iPhone with light marks on the frame. Battery replaced last month. Cameras, speakers, and Face ID all work.'),
    item('seller', 'Electronics', 'iPhone XR 128GB, Black', 23900, 'refurbished', 'Uttara, Dhaka', [9], 131, 'Refurbished with a new battery and screen. Every function was tested. Includes a charger and a seven-day check period.'),
    item('seller', 'Electronics', 'Canon EOS R10 with 18-45mm Lens', 92000, 'like-new', 'Uttara, Dhaka', [2], 162, 'Shutter count is under 4,000. Sensor and lens are clean. Comes with a strap, one battery, and the original charger.', featured),
    item('seller', 'Electronics', 'Sage Over-Ear Wireless Headphones', 6200, 'like-new', 'Gulshan, Dhaka', [12], 98, 'Active noise cancelling and about 30 hours of battery life. Ear pads are clean. A travel pouch and cable are included.', featured),
    item('seller', 'Electronics', 'Creator Bundle: Camera, Phone, and Headphones', 54000, 'used', 'Banani, Dhaka', [3, 1], 76, 'Mirrorless camera, spare smartphone, and studio headphones sold together. All three were tested and are ready to use.'),
    item('seller2', 'Electronics', 'Vintage 35mm Film Camera', 14500, 'used', 'Khulshi, Chattogram', [15], 88, 'Mechanical film camera with a working light meter. The lens is clear and the leather case shows honest wear.'),
    item('seller', 'Furniture', 'Solid Teak Study Desk with Chair', 12800, 'used', 'Banani, Dhaka', [10, 4], 143, 'Solid teak with one wide drawer and a matching chair. There are two small scratches on the back edge. Buyer arranges the van.', featured),
    item('seller', 'Furniture', 'Oak Writing Table for Small Rooms', 9600, 'like-new', 'Bashundhara, Dhaka', [4], 67, 'A slim oak table that fits under a window. Used for six months in a guest room. The legs unscrew for easy moving.'),
    item('seller', 'Furniture', 'Ergonomic Mesh Office Chair', 8900, 'used', 'Mirpur, Dhaka', [16], 172, 'Adjustable headrest, arms, and lumbar support. The gas lift holds its height. The mesh has no tears.', featured),
    item('seller2', 'Furniture', 'Four-Tier Oak Bookshelf', 7400, 'used', 'Zindabazar, Sylhet', [13], 91, 'Sturdy open shelf, 150 cm tall. One shelf has a faint cup mark. It can be taken apart for delivery.'),
    item('seller', 'Furniture', 'Copper Arm Desk Lamp', 2200, 'like-new', 'Dhanmondi, Dhaka', [1], 54, 'Adjustable copper lamp with a warm LED bulb. The joints are firm and the cable is original.'),
    item('seller2', 'Vehicles', 'City Hybrid Commuter Bicycle', 15500, 'like-new', 'Nasirabad, Chattogram', [11], 156, 'Seven gears, disc brakes, and mudguards. Serviced last month with new brake pads. Includes a lock and a front bag.', featured),
    item('seller2', 'Vehicles', 'Classic Green City Bicycle with Basket', 11800, 'used', 'Agrabad, Chattogram', [5], 119, 'A comfortable upright bicycle for short trips. New tyres, a leather saddle, and a wicker basket.'),
    item('seller2', 'Vehicles', 'Refurbished Touring Bicycle, 27 Gears', 21500, 'refurbished', 'Khulshi, Chattogram', [11, 5], 83, 'Rebuilt with a new chain, cassette, and cables. The frame is straight and has fresh paint. Suitable for long rides.'),
    item('seller2', 'Books', 'Modern Fiction Set, 8 Books', 2400, 'used', 'Shahbagh, Dhaka', [6], 102, 'Eight paperbacks including Normal People and The Overstory. The pages are clean, with light creases on the spines.', featured),
    item('seller2', 'Books', 'Sapiens and Educated, Paperback Pair', 850, 'like-new', 'Shahbagh, Dhaka', [6], 64, 'Two popular non-fiction paperbacks, read once. No writing or folded pages.'),
    item('seller2', 'Books', 'Design and Interiors Book Stack', 3200, 'used', 'Zindabazar, Sylhet', [1], 41, 'Large hardcover books on interiors, art, and photography. Dust jackets are included and show minor wear.'),
    item('seller2', 'Fashion', 'Tan Leather Tote Bag', 5800, 'like-new', 'Gulshan, Dhaka', [7], 134, 'Full-grain leather tote with an inside zip pocket. Carried only a few times. The corners are clean.', featured),
    item('seller2', 'Fashion', 'Minimal Wristwatch with Leather Strap', 3900, 'used', 'Banani, Dhaka', [15, 7], 77, 'Slim watch with a new battery and a brown leather strap. The glass has one hairline mark near the edge.'),
    item('seller2', 'Fashion', 'Olive Linen Shirt, Medium', 1100, 'new', 'Mohammadpur, Dhaka', [7], 39, 'A new linen shirt that was never worn. Medium size with a relaxed fit. The spare buttons are included.'),
    item('seller2', 'Fashion', 'Chunky Knit Wool Sweater', 1650, 'like-new', 'Sylhet Sadar, Sylhet', [15], 46, 'A warm cream sweater, worn for one winter. No pulls or stains. Fits sizes M to L.'),
    item('seller2', 'Home Appliances', '7kg Front-Load Washing Machine', 26500, 'used', 'Mohammadpur, Dhaka', [14], 148, 'Runs quietly and drains well. Used for three years by a small family. Pipes and the manual are included.', featured),
    item('seller2', 'Home Appliances', 'Compact Washer for Apartments', 19800, 'refurbished', 'Halishahar, Chattogram', [8], 73, 'New drum bearings and door seal fitted this year. Fits below a kitchen counter. Three-month service promise.'),
    item('seller2', 'Home Appliances', 'Espresso Machine with Grinder', 22500, 'like-new', 'Gulshan, Dhaka', [8], 95, 'Makes café-style coffee at home. Cleaned and descaled this month. Includes a milk jug and tamper.'),
    item('seller', 'Electronics', 'Mirrorless Camera Body Only', 47500, 'used', 'Mirpur, Dhaka', [2], 0, 'Camera body with a clean sensor and a small mark on the base plate. The battery and charger are included.', { status: 'pending' }),
    item('seller2', 'Furniture', 'White Mesh Task Chair', 7600, 'like-new', 'Nasirabad, Chattogram', [16], 0, 'A light task chair with adjustable arms. Used in a home office for four months.', { status: 'pending' }),
];

/** Completed sales. `daysAgo` spreads them over the last months so the charts have a trend. */
export const demoSales = [
    { seller: 'seller', category: 'Electronics', title: 'Noise Cancelling Headphones', image: 12, price: 7800, daysAgo: 148, status: 'delivered', rating: 5, comment: 'Exactly as described and packed with care. The headphones look almost new.' },
    { seller: 'seller2', category: 'Books', title: 'Classic Novels Collection', image: 6, price: 1900, daysAgo: 121, status: 'delivered', rating: 4, comment: 'Clean pages and quick delivery. One cover had a small fold that was mentioned.' },
    { seller: 'seller', category: 'Furniture', title: 'Wooden Work Desk', image: 10, price: 11200, daysAgo: 96, status: 'delivered', rating: 5, comment: 'The desk is solid and the seller helped me arrange a van. Very smooth experience.' },
    { seller: 'seller2', category: 'Vehicles', title: 'Single-Speed City Bicycle', image: 5, price: 9800, daysAgo: 70, status: 'delivered', rating: 5, comment: 'Rides beautifully. Knowing the payment was held until delivery gave me confidence.' },
    { seller: 'seller', category: 'Electronics', title: 'iPhone 12 128GB, Blue', image: 9, price: 38500, daysAgo: 44, status: 'delivered', rating: 4, comment: 'Battery health matched the listing. The seller answered every question quickly.' },
    { seller: 'seller2', category: 'Home Appliances', title: '6kg Washing Machine', image: 14, price: 18500, daysAgo: 23, status: 'delivered', rating: 5, comment: 'Works perfectly and came with all the pipes. Great value for our first home.' },
    { seller: 'seller2', category: 'Fashion', title: 'Leather Shoulder Bag', image: 7, price: 4600, daysAgo: 4, status: 'shipped' },
    { seller: 'seller', category: 'Furniture', title: 'Mesh Desk Chair', image: 16, price: 6900, daysAgo: 1, status: 'confirmed' },
] as const;
