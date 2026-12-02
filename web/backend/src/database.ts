import mongoose from 'mongoose';

export function connectDatabase(uri: string) {
  return mongoose.connect(uri, {
    autoIndex: false, serverSelectionTimeoutMS: 5000, maxPoolSize: 20, minPoolSize: 0,
    maxIdleTimeMS: 60000, waitQueueTimeoutMS: 5000,
  });
}
