export type Product = {
    id: string;
    name: string;
    description: string;
    category: string;
    price: number;
    previousPrice: number;
    location: string;
    image: string;
    condition: string;
    rating: string;
    featured?: boolean;
};

export const categories = [
    { name: 'Electronics', count: 1420, image: 'image_3.webp' },
    { name: 'Furniture', count: 860, image: 'image_4.webp' },
    { name: 'Vehicles', count: 510, image: 'image_5.webp' },
    { name: 'Books', count: 1190, image: 'image_6.webp' },
    { name: 'Fashion', count: 940, image: 'image_7.webp' },
    { name: 'Home Appliances', count: 635, image: 'image_8.webp' },
];

export const products: Product[] = [
    {
        id: 'iphone-13',
        name: 'iPhone 13 128GB — Midnight',
        description: 'Pre-owned Electronics in Like New condition.',
        category: 'Electronics',
        price: 48500,
        previousPrice: 78000,
        location: 'Dhanmondi, Dhaka',
        image: 'image_9.webp',
        condition: 'Like New',
        rating: '4.9',
        featured: true,
    },
    {
        id: 'study-desk',
        name: 'Solid Teak Wooden Study Desk',
        description: 'Pre-owned Furniture in Gently Used condition.',
        category: 'Furniture',
        price: 12800,
        previousPrice: 19500,
        location: 'Banani, Dhaka',
        image: 'image_10.webp',
        condition: 'Gently Used',
        rating: '4.8',
    },
    {
        id: 'canon-m50',
        name: 'Canon EOS M50 + 50mm Lens',
        description: 'Pre-owned Electronics in Like New condition.',
        category: 'Electronics',
        price: 42000,
        previousPrice: 64000,
        location: 'Uttara, Dhaka',
        image: 'image_2.webp',
        condition: 'Like New',
        rating: '5.0',
        featured: true,
    },
    {
        id: 'office-chair',
        name: 'Ergonomic Mesh Office Chair',
        description: 'Pre-owned Furniture in Good condition.',
        category: 'Furniture',
        price: 8900,
        previousPrice: 14500,
        location: 'Mirpur, Dhaka',
        image: 'image_16.webp',
        condition: 'Good',
        rating: '4.7',
    },
    {
        id: 'bicycle',
        name: 'City Hybrid Commuter Bicycle',
        description: 'Pre-owned Vehicles in Like New condition.',
        category: 'Vehicles',
        price: 15500,
        previousPrice: 24000,
        location: 'Nasirabad, Chattogram',
        image: 'image_11.webp',
        condition: 'Like New',
        rating: '4.8',
    },
    {
        id: 'headphones',
        name: 'ANC Bluetooth Headphones',
        description: 'Pre-owned Electronics in Mint condition.',
        category: 'Electronics',
        price: 6200,
        previousPrice: 11000,
        location: 'Gulshan, Dhaka',
        image: 'image_12.webp',
        condition: 'Mint',
        rating: '4.9',
    },
    {
        id: 'bookshelf',
        name: '4-Tier Minimalist Oak Bookshelf',
        description: 'Pre-owned Furniture in Gently Used condition.',
        category: 'Furniture',
        price: 7400,
        previousPrice: 11500,
        location: 'Zindabazar, Sylhet',
        image: 'image_13.webp',
        condition: 'Gently Used',
        rating: '4.6',
    },
    {
        id: 'washer',
        name: '7kg Front-Load Washing Machine',
        description: 'Pre-owned Home Appliances in Good condition.',
        category: 'Home Appliances',
        price: 26500,
        previousPrice: 42000,
        location: 'Mohammadpur, Dhaka',
        image: 'image_14.webp',
        condition: 'Good',
        rating: '4.8',
    },
];

export const testimonials = [
    {
        quote: 'Bought a Canon M50 from a verified seller in Uttara. The checkout felt completely safe, and the camera arrived in spotless condition.',
        initials: 'NR',
        name: 'Nadia Rahman',
        city: 'Dhaka',
        role: 'Buyer',
    },
    {
        quote: 'Cleared out my study desk and bookshelf before moving apartments. Both sold within four days without any spam messages.',
        initials: 'FC',
        name: 'Farhan Chowdhury',
        city: 'Chattogram',
        role: 'Seller',
    },
    {
        quote: 'The AI assistant saved me hours of scrolling—it found a gently used washing machine in my exact budget right in Mohammadpur.',
        initials: 'TA',
        name: 'Tasnim Akter',
        city: 'Dhaka',
        role: 'Buyer',
    },
];
