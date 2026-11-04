// config/mongodb.js
// Native MongoDB Driver (MongoClient) connection utility
const { MongoClient, ServerApiVersion } = require('mongodb');
require('dotenv').config();

// Connection URI from environment variable or Atlas URI template
const uri = process.env.MONGODB_URI || "mongodb+srv://dabhijitesh774_db_user:<db_password>@jvdcrm.wbats4x.mongodb.net/?retryWrites=true&w=majority";

// Create a MongoClient instance with stable API configuration
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

let isConnected = false;

/**
 * Connect to MongoDB Atlas / Server
 * @returns {Promise<MongoClient>}
 */
async function connectToMongoDB() {
  try {
    if (!isConnected) {
      await client.connect();
      // Send a ping to confirm a successful connection
      await client.db("admin").command({ ping: 1 });
      isConnected = true;
      console.log("[MongoDB] You successfully connected to MongoDB Atlas!");
    }
    return client;
  } catch (err) {
    console.error("[MongoDB] Connection Error:", err);
    throw err;
  }
}

/**
 * Get the database instance
 * @param {string} [dbName] - Database name, defaults to 'jvd_crm'
 */
function getDb(dbName = 'jvd_crm') {
  return client.db(dbName);
}

/**
 * Disconnect from MongoDB
 * Call this only when your application terminates
 */
async function disconnectFromMongoDB() {
  if (isConnected) {
    await client.close();
    isConnected = false;
    console.log("[MongoDB] Disconnected from MongoDB.");
  }
}

module.exports = {
  client,
  connectToMongoDB,
  getDb,
  disconnectFromMongoDB
};
