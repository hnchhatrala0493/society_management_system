import mongoose from 'mongoose';

export function connectDatabase(uri: string, serverSelectionTimeoutMS = 5000) {
  return mongoose.connect(uri, {
    autoIndex: false, serverSelectionTimeoutMS, maxPoolSize: 20, minPoolSize: 0,
    maxIdleTimeMS: 60000, waitQueueTimeoutMS: 5000,
  });
}
