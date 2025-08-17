require('dotenv').config()
const express = require('express')
const cors = require('cors')
const cookieParser = require('cookie-parser')
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb')
const jwt = require('jsonwebtoken')
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY)
const port = process.env.PORT || 3000
const app = express()
// middleware
const corsOptions = {
  origin: ['http://localhost:5173', 'http://localhost:5174'],
  credentials: true,
  optionSuccessStatus: 200,
}
app.use(cors(corsOptions))

app.use(express.json())
app.use(cookieParser())



const verifyToken = async (req, res, next) => {
  const token = req.cookies?.token

  if (!token) {
    return res.status(401).send({ message: 'unauthorized access' })
  }
  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) {
      console.log(err)
      return res.status(401).send({ message: 'unauthorized access' })
    }
    req.user = decoded
    next()
  })
}

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(process.env.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
})
async function run() {
  const db = client.db('BloodDB')
  const bloodCollection = db.collection('bloods')
  const donationRequestCollection = db.collection('donationRequests')
  const userCollection = db.collection('users')
  const blogCollection = db.collection('blogs');
  const contactCollection = db.collection('contacts');
  const fundCollection = db.collection('funds');

  try {

    //verify Admin
    const verifyAdmin = async (req, res, next) => {
      const email = req?.user?.email
      const user = await userCollection.findOne({ email })
      if (!user || user?.role !== 'admin') return res.status(403).send({ message: 'Admin only action', role: user?.role })
      next()
    }
    //verify Volunteer
    const verifyVolunteer = async (req, res, next) => {
      const email = req?.user?.email
      const user = await userCollection.findOne({ email })
      if (!user || user?.role !== 'volunteer') return res.status(403).send({ message: 'Volunteer only action', role: user?.role })
      next()
    }


    // Generate jwt token
    app.post('/jwt', async (req, res) => {
      const email = req.body
      const token = jwt.sign(email, process.env.ACCESS_TOKEN_SECRET, {
        expiresIn: '365d',
      })
      res
        .cookie('token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
        })
        .send({ success: true })
    })
    // Logout
    app.get('/logout', async (req, res) => {
      try {
        res
          .clearCookie('token', {
            maxAge: 0,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
          })
          .send({ success: true })
      } catch (err) {
        res.status(500).send(err)
      }
    })

    //create signUp user save or update a user info in db
    app.post('/user', async (req, res) => {
      const userData = req.body
      userData.role = 'donor'
      userData.status = 'active'
      userData.created_at = new Date().toISOString()
      userData.last_loggedIn = new Date().toISOString()
      const query = {
        email: userData?.email
      }
      const alreadyExists = await userCollection.findOne(query)

      if (!!alreadyExists) {

        const result = await userCollection.updateOne({ query }, {
          $set: {
            name: userData.name,
            image: userData.image,
            bloodGroup: userData.bloodGroup,
            district: userData.district,
            upazila: userData.upazila,
            last_loggedIn: new Date().toISOString()
          },
          $setOnInsert: {
            created_at: new Date().toISOString(),
          },
        }
        )
        return res.send(result)
      }

      const result = await userCollection.insertOne(userData)
      res.send(result);
    })

    //get user roles
    app.get('/users/role/:email', async (req, res) => {
      const email = req.params.email
      const result = await userCollection.findOne({ email })
      if (!result) return res.status(404).send({ message: 'User Not Found' })
      res.send({ role: result?.role })
    })

    //Get User By Email
    app.get('/user/:email', async (req, res) => {
      const email = req.params.email
      const result = await userCollection.findOne({ email })
      res.send(result)
    })


    // ✅ PATCH update profile (name, image, bloodGroup, district, upazila)
    app.patch('/user/:email', async (req, res) => {
      const email = req.params.email;
      const updates = req.body;

      const result = await userCollection.updateOne(
        { email },
        { $set: updates }
      );

      res.send(result);
    });


    // --- ROUTES ---
    //Donor plane

    // Get max 3 recent donation requests for logged-in donor
    app.get('/requests/recent', verifyToken, async (req, res) => {
      try {
        const email = req.user.email; // coming from JWT token
        const requests = await donationRequestCollection
          .find({ requesterEmail: email })
          .sort({ createdAt: -1 })
          .limit(3)
          .toArray();

        res.send(requests);
      } catch (error) {
        res.status(500).send({ message: 'Failed to fetch donation requests', error });
      }
    });



    // POST: Create a donation request
    app.post('/create-donation-request', async (req, res) => {
      try {
        const request = req.body;


        const user = await userCollection.findOne({ email: request.requesterEmail });
        if (!user || user.status === 'blocked') {
          return res.status(403).send({ message: 'Access denied. You are blocked.' });
        }


        request.status = 'pending';

        const result = await donationRequestCollection.insertOne(request);
        res.send(result);
      } catch (err) {
        console.error('Error creating donation request:', err);
        res.status(500).send({ message: 'Server error' });
      }
    });

    //Get all Donation request
    app.get('/all-create-donation-request', async(req,res)=>{
      const result = await donationRequestCollection.find().toArray()
      console.log(result);
      res.send(result)
    })

    // filter by status
    app.get('/create-donation-request', async (req, res) => {
      try {
        const { status } = req.query;
        const result = await donationRequestCollection.find({ status: "pending" }).toArray();
        res.send(result);
      } catch (error) {
        res.status(500).send({ error: 'Failed to fetch donation requests' });
      }
    });

    //GET a single donation request
    app.get('/create-donation-request/:id', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const request = await donationRequestCollection.findOne({ _id: new ObjectId(id) });
        if (!request) return res.status(404).send({ message: 'Request not found' });

        res.send(request);
      } catch (error) {
        res.status(500).send({ error: 'Failed to fetch request details' });
      }
    });

    //confirm & update donation status
    app.patch('/create-donation/confirm/:id', async (req, res) => {
      try {
        const id = req.params.id;
        const { donorName, donorEmail } = req.body;

        const result = await donationRequestCollection.updateOne(
          { _id: new ObjectId(id), status: 'pending' },
          {
            $set: {
              status: 'inprogress',
              donorName,
              donorEmail,
            },
          }
        );

        res.send(result);
      } catch (err) {
        res.status(500).send({ error: 'Failed to confirm donation' });
      }
    });



    // Update donation request status: only allowed transitions
    app.put('/requests/:id/status', verifyToken, async (req, res) => {
      const { id } = req.params;
      const { status } = req.body;

      if (!['done', 'canceled'].includes(status)) {
        return res.status(400).send({ message: 'Invalid status update' });
      }

      try {
        const result = await donationRequestCollection.updateOne(
          { _id: new ObjectId(id), status: 'inprogress' },
          { $set: { status } }
        );

        res.send({ success: result.modifiedCount > 0 });
      } catch (error) {
        res.status(500).send({ message: 'Error updating status', error });
      }
    });



    // 1. Get 3 recent donation requests for logged-in donor

    // ✅ Get all donation requests for logged-in donor
    app.get('/donation-requests', verifyToken, async (req, res) => {
      try {
        const email = req.user.email;
        const status = req.query.status;
        const query = { requesterEmail: email };
        if (status && ['pending', 'inprogress', 'done', 'canceled'].includes(status)) {
          query.status = status;
        }
        const requests = await donationRequestCollection.find(query).sort({ _id: -1 }).toArray();
        res.send(requests);
      } catch (err) {
        res.status(500).send({ message: 'Failed to fetch donation requests' });
      }
    });

    // ✅ Get single donation request by ID
    app.get('/donation-requests/:id', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const request = await donationRequestCollection.findOne({ _id: new ObjectId(id) });
        if (!request) return res.status(404).send({ message: 'Not found' });
        res.send(request);
      } catch {
        res.status(500).send({ message: 'Error fetching request' });
      }
    });

    // ✅ Update donation request by ID
    app.put('/donation-requests/:id', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const updateData = { ...req.body };
        delete updateData._id; // Prevent trying to modify _id

        const result = await donationRequestCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updateData }
        );

        res.send(result);
      } catch (error) {
        console.error('Error updating request:', error);
        res.status(500).send({ message: 'Update failed' });
      }
    });


    // ✅ Delete donation request
    app.delete('/donation-requests/:id', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const result = await donationRequestCollection.deleteOne({ _id: new ObjectId(id) });
        res.send(result);
      } catch {
        res.status(500).send({ message: 'Delete failed' });
      }
    });



    //Admin plane
    app.post('/users', async (req, res) => {
  const user = req.body
  const existingUser = await userCollection.findOne({ email: user.email })
  if (existingUser) return res.send({ message: 'User already exists' })

  user.role = 'user' // default role
  const result = await userCollection.insertOne(user)
  res.send(result)
})


    //1. GET all user
    app.get('/users', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const status = req.query.status || 'all';
        let query = {};
        if (status !== 'all') {
          query.status = status;
        }

        const users = await userCollection.find(query).toArray();
        res.send({ users });
      } catch (err) {
        res.status(500).send({ message: 'Failed to fetch users' });
      }
    });

    //user status
    app.patch('/users/:id/status', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const { status } = req.body;

        if (!['active', 'blocked'].includes(status)) {
          return res.status(400).send({ message: 'Invalid status' });
        }

        const result = await userCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { status } }
        );
        res.send(result);
      } catch (err) {
        res.status(500).send({ message: 'Failed to update user status' });
      }
    });


    //user role status
    app.patch('/users/:id/role', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const { role } = req.body;

        if (!['admin', 'volunteer'].includes(role)) {
          return res.status(400).send({ message: 'Invalid role' });
        }

        const result = await userCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { role } }
        );

        res.send(result);
      } catch (err) {
        res.status(500).send({ message: 'Failed to update user role' });
      }
    });


    //get user by their role
    app.get('/users/role/:email', verifyToken, async (req, res) => {
      const email = req.params.email
      const filter = { email: email }
      const result = await userCollection.findOne(filter)
      if (!result) return res.status(404).send({ message: 'User Not Found' })
      res.send({ role: result?.role })
    })

    //static page user
    app.get('/dashboard-stats', verifyToken, async (req, res) => {
      try {
        const totalUsers = await userCollection.countDocuments({ role: 'donor' });
        const totalDonationRequests = await donationRequestCollection.estimatedDocumentCount();
        res.send({
          totalUsers,
          totalDonationRequests
        });
      } catch (error) {
        console.error('Error in /dashboard-stats:', error);
        res.status(500).send({ message: 'Server error' });
      }
    });



    // GET all donation requests (Admin only)
    app.get('/all-donation-requests', verifyToken, async (req, res) => {
      try {
        const userEmail = req.user.email;
        const user = await userCollection.findOne({ email: userEmail });

        if (!user || user.role !== 'admin' && user.role !== 'volunteer') {
          return res.status(403).send({ message: 'Forbidden: Admins only' });
        }

        const { status } = req.query;
        let query = {};

        // Filter by status if provided (except 'all')
        if (status && status !== 'all') {
          query.status = status;
        }


        const result = await donationRequestCollection.find(query).sort({ _id: -1 }).toArray();
        res.send(result);
      } catch (error) {
        console.error('Error fetching all donation requests:', error);
        res.status(500).send({ message: 'Internal server error' });
      }
    });

    // Update donation status (done or canceled)
    app.put('/donation-requests/:id/status', verifyToken, async (req, res) => {
      try {
        const id = req.params.id;
        const { status } = req.body;

        if (!['done', 'canceled'].includes(status)) {
          return res.status(400).json({ message: 'Invalid status update' });
        }

        const request = await donationRequestCollection.findOne({ _id: new ObjectId(id) });
        if (!request) {
          return res.status(404).json({ message: 'Request not found' });
        }

        if (request.donationStatus !== 'inprogress') {
          return res.status(400).json({ message: 'Status can only be changed from inprogress' });
        }

        await donationRequestCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { donationStatus: status } }
        );

        res.json({ message: 'Status updated' });
      } catch (error) {
        console.error('Error updating donation status:', error);
        res.status(500).json({ message: 'Server error' });
      }
    });



    //Search Donor
    app.get('/search-donors', async (req, res) => {
      try {
        const { bloodGroup, district, upazila } = req.query;

        // Check if all required fields are present
        if (!bloodGroup || !district || !upazila) {
          return res.status(400).send({ message: 'Missing required query parameters' });
        }



        // Convert district ID to number if it's stored as number in DB
        const districtId = parseInt(district);

        // Find donors with matching blood group, district ID, and upazila
        const donors = await userCollection.find({
          role: 'donor',
          status: 'active',
          bloodGroup: bloodGroup,
          district: districtId,
          upazila: upazila
        }).project({ password: 0 }).toArray();

        // Read district name from JSON to return readable location
        const districtsPath = path.join(__dirname, 'data', 'districts.json'); // adjust path if needed
        const districtsData = JSON.parse(fs.readFileSync(districtsPath, 'utf-8'));
        const matchedDistrict = districtsData.find(d => d.id === districtId);
        const districtName = matchedDistrict?.name || '';

        // Add readable district name to response
        const enrichedDonors = donors.map(donor => ({
          ...donor,
          districtName
        }));

        res.send(enrichedDonors);
      } catch (error) {
        console.error('Error in /search-donors:', error);
        res.status(500).send({ message: 'Internal Server Error' });
      }
    });

    //Contact
    app.post('/contact', async (req, res) => {
      try {
        const { name, email, contact, message } = req.body;
        if (!name || !email || !message || !contact) {
          return res.status(400).send({ message: 'All fields are required' });
        }
        const contactData = {
          name,
          email,
          contact,
          message,
        };

        const result = await contactCollection.insertOne(contactData);

        res.send({ message: 'Message sent successfully', insertedId: result.insertedId });
      } catch (error) {
        console.error('Error saving contact message:', error);
        res.status(500).send({ message: 'Internal Server Error' });
      }
    });




    // GET all blogs
    app.get('/blogs', verifyToken, async (req, res) => {
      const status = req.query.status || 'all';
      const filter = status === 'all' ? {} : { status };
      const result = await blogCollection.find(filter).sort({ createdAt: -1 }).toArray();
      res.send(result);
    });

    // POST create new blog
    app.post('/blogs', verifyToken, async (req, res) => {
      const blog = {
        title: req.body.title,
        thumbnail: req.body.thumbnail,
        content: req.body.content,
        status: 'draft',
        createdAt: new Date(),

      };
      const result = await blogCollection.insertOne(blog);
      res.send(result);
    });

    // PATCH update status (admin only)
    app.patch('/blogs/:id/status', verifyToken, verifyAdmin, async (req, res) => {
      const id = req.params.id;
      const { status } = req.body;
      if (req.user.role !== 'admin') {
        return res.status(403).send({ message: 'Forbidden: Only admin can publish' });
      }
      const result = await blogCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status } }
      );
      res.send(result);
    });

    // DELETE blog (admin only)
    app.delete('/blogs/:id', verifyToken, verifyAdmin, async (req, res) => {
      const id = req.params.id;
      if (req.user.role !== 'admin') {
        return res.status(403).send({ message: 'Forbidden: Only admin can delete blogs' });
      }
      const result = await blogCollection.deleteOne({ _id: new ObjectId(id) });
      res.send(result);
    });




    //Funding plane
    //create a fund
    app.post('/create-payment-intent', async (req, res) => {
      try {
        const fundingData = req.body;

        if (!fundingData.donarAmount || isNaN(fundingData.donarAmount)) {
          return res.status(400).json({ error: "Invalid amount" });
        }
        const amountInCents = Math.round(Number(fundingData.donarAmount) * 100);
        console.log(amountInCents);
        //strripe.....
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amountInCents,
          currency: 'usd',
          automatic_payment_methods: {
            enabled: true,
          },
        });
        console.log(paymentIntent);
        console.log(fundingData, amountInCents);
        res.send({ clientSecret: paymentIntent.client_secret })
      } catch (error) {

      }
    });

    //save fund data database
    app.post('/funding', async(req,res)=>{
      const fundingData = req.body
      console.log(fundingData);
      const result = await fundCollection.insertOne(fundingData)
      res.send(result)
    })

    //Get the Fund
    app.get('/funds', async (req, res) => {
      try {
        const funds = await fundCollection.find()
          .sort({ date: -1 }) // newest first
          .toArray();

        res.send(funds);
      } catch (error) {
        res.status(500).send({ message: 'Failed to fetch funds', error });
      }
    });
    

   //Status 
  app.get("/stats", async (req, res) => {
  try {
    const donorCount = await userCollection.countDocuments({ role: "donor" });
    const districtCount = 64; 
    const bloodGroups = 8;

    res.json({
      donors: donorCount,
      districts: districtCount,
      bloodGroups,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});



    //public blogs pages
    //GEt all published data
    app.get('/blog', async (req, res) => {
      const status = req.query.status || 'published';
      const blogs = await blogCollection.find({ status }).sort({ createdAt: -1 }).toArray();
      res.send(blogs);
    });

    //Get single published data
    app.get('/blog/:id', async (req, res) => {
      const blog = await blogCollection.findOne({ _id: new ObjectId(req.params.id) });
      res.send(blog);
    });







    // Send a ping to confirm a successful connection
    // await client.db('admin').command({ ping: 1 })
    // console.log(
    //   'Pinged your deployment. You successfully connected to MongoDB!'
    // )
  } finally {
    // Ensures that the client will close when you finish/error
  }
}
run().catch(console.dir)

app.get('/', (req, res) => {
  res.send('Hello from plantNet Server..')
})

app.listen(port, () => {
  console.log(`plantNet is running on port ${port}`)
})
