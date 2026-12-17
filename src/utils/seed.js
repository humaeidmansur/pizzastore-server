import { getDB } from "../config/db.js";

export const CATEGORIES = [
  "Cheese",
  "Pepperoni",
  "BBQ Chicken",
  "Vegetarian",
  "Spicy",
  "Seafood",
];

export async function seedIfNeeded() {
  const db = getDB();
  const count = await db.collection("menuItems").countDocuments();
  if (count > 0) return;

  const now = new Date();
  const demoVendorEmail = "vendor@pizzahub.demo";
  let vendor = await db.collection("user").findOne({ email: demoVendorEmail });
  if (!vendor) {
    const res = await db.collection("user").insertOne({
      name: "PizzaHub Kitchen",
      email: demoVendorEmail,
      emailVerified: true,
      image: null,
      role: "vendor",
      vendorStatus: "premium",
      subscriptionStatus: "active",
      createdAt: now,
      updatedAt: now,
    });
    vendor = { _id: res.insertedId, name: "PizzaHub Kitchen", vendorStatus: "premium" };
  }

  const img = {
    Cheese: "https://images.unsplash.com/photo-1513104890138-7c749659a591?q=80&w=1200&auto=format&fit=crop",
    Pepperoni: "https://images.unsplash.com/photo-1628840042765-356cda07504e?q=80&w=1200&auto=format&fit=crop",
    "BBQ Chicken": "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?q=80&w=1200&auto=format&fit=crop",
    Vegetarian: "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?q=80&w=1200&auto=format&fit=crop",
    Spicy: "https://images.unsplash.com/photo-1593560708920-61dd98c46a4e?q=80&w=1200&auto=format&fit=crop",
    Seafood: "https://images.unsplash.com/photo-1595708684082-a173bb3a06c5?q=80&w=1200&auto=format&fit=crop",
  };

  const items = [
    { name: "Classic Margherita", category: "Cheese", price: 12.99, description: "San Marzano tomato sauce, fresh mozzarella, basil, and extra virgin olive oil on a hand-tossed crust.", ingredients: ["Mozzarella", "Tomato Sauce", "Fresh Basil", "Olive Oil"], isFeatured: true },
    { name: "Four Cheese Delight", category: "Cheese", price: 14.99, description: "A rich blend of mozzarella, cheddar, parmesan, and gorgonzola melted to perfection.", ingredients: ["Mozzarella", "Cheddar", "Parmesan", "Gorgonzola"], isFeatured: false },
    { name: "Double Pepperoni", category: "Pepperoni", price: 15.99, description: "Loaded with double pepperoni, mozzarella, and our signature tomato sauce.", ingredients: ["Pepperoni", "Mozzarella", "Tomato Sauce"], isFeatured: true },
    { name: "Pepperoni Supreme", category: "Pepperoni", price: 16.99, description: "Pepperoni with bell peppers, onions, and olives for the perfect bite.", ingredients: ["Pepperoni", "Bell Peppers", "Onions", "Olives"], isFeatured: false },
    { name: "Smoky BBQ Chicken", category: "BBQ Chicken", price: 17.99, description: "Grilled chicken, smoky BBQ sauce, red onions, and cilantro on a golden crust.", ingredients: ["Grilled Chicken", "BBQ Sauce", "Red Onion", "Cilantro"], isFeatured: true },
    { name: "BBQ Ranch Chicken", category: "BBQ Chicken", price: 16.99, description: "Tender chicken with BBQ ranch drizzle, bacon bits, and melted mozzarella.", ingredients: ["Chicken", "BBQ Ranch", "Bacon", "Mozzarella"], isFeatured: false },
    { name: "Garden Veggie", category: "Vegetarian", price: 13.99, description: "Fresh mushrooms, bell peppers, onions, olives, and tomatoes on a crisp crust.", ingredients: ["Mushrooms", "Bell Peppers", "Onions", "Olives", "Tomatoes"], isFeatured: true },
    { name: "Pesto Veggie", category: "Vegetarian", price: 14.99, description: "Basil pesto base topped with sun-dried tomatoes, spinach, and feta cheese.", ingredients: ["Pesto", "Spinach", "Sun-dried Tomatoes", "Feta"], isFeatured: false },
    { name: "Spicy Diablo", category: "Spicy", price: 15.99, description: "Spicy pepperoni, jalapeños, chili flakes, and hot sauce for heat lovers.", ingredients: ["Pepperoni", "Jalapeños", "Chili Flakes", "Hot Sauce"], isFeatured: true },
    { name: "Firecracker Chicken", category: "Spicy", price: 16.99, description: "Spicy chicken, roasted peppers, and a fiery sriracha drizzle.", ingredients: ["Spicy Chicken", "Roasted Peppers", "Sriracha", "Mozzarella"], isFeatured: false },
    { name: "Ocean Delight", category: "Seafood", price: 18.99, description: "Succulent shrimp, calamari, garlic, and herbs on a creamy white sauce base.", ingredients: ["Shrimp", "Calamari", "Garlic", "Herbs"], isFeatured: true },
    { name: "Garlic Shrimp Pizza", category: "Seafood", price: 19.99, description: "Juicy garlic shrimp with cherry tomatoes, parsley, and lemon zest.", ingredients: ["Shrimp", "Garlic", "Cherry Tomatoes", "Parsley"], isFeatured: false },
  ].map((item) => ({
    ...item,
    image: img[item.category],
    vendorId: vendor._id,
    vendorName: vendor.name,
    status: "approved",
    isActive: true,
    averageRating: 4.8,
    reviewCount: 24,
    createdAt: now,
    updatedAt: now,
  }));

  await db.collection("menuItems").insertMany(items);
  console.log(`Seeded ${items.length} menu items`);
}
