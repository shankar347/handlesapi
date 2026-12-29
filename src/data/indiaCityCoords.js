/** Approx city centers for Discover distance (degrees). */
const CITY_COORDS = {
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Kolkata: { lat: 22.5726, lng: 88.3639 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Ahmedabad: { lat: 23.0225, lng: 72.5714 },
  Jaipur: { lat: 26.9124, lng: 75.7873 },
  Kochi: { lat: 9.9312, lng: 76.2673 },
  Goa: { lat: 15.2993, lng: 74.124 },
  Chandigarh: { lat: 30.7333, lng: 76.7794 },
  Coimbatore: { lat: 11.0168, lng: 76.9558 },
  Madurai: { lat: 9.9252, lng: 78.1198 },
  Tiruchirappalli: { lat: 10.7905, lng: 78.7047 },
  Trichy: { lat: 10.7905, lng: 78.7047 },
  Salem: { lat: 11.6643, lng: 78.146 },
  Tirunelveli: { lat: 8.7139, lng: 77.7567 },
  Erode: { lat: 11.341, lng: 77.7172 },
  Vellore: { lat: 12.9165, lng: 79.1325 },
  Thoothukudi: { lat: 8.7642, lng: 78.1348 },
  Thanjavur: { lat: 10.787, lng: 79.1378 },
  Nagercoil: { lat: 8.1833, lng: 77.4119 },
  Hosur: { lat: 12.7409, lng: 77.8253 },
  Tiruppur: { lat: 11.1085, lng: 77.3411 },
  Pondicherry: { lat: 11.9416, lng: 79.8083 },
  Lucknow: { lat: 26.8467, lng: 80.9462 },
  Kanpur: { lat: 26.4499, lng: 80.3319 },
  Varanasi: { lat: 25.3176, lng: 82.9739 },
  Indore: { lat: 22.7196, lng: 75.8577 },
  Bhopal: { lat: 23.2599, lng: 77.4126 },
  Nagpur: { lat: 21.1458, lng: 79.0882 },
  Surat: { lat: 21.1702, lng: 72.8311 },
  Vadodara: { lat: 22.3072, lng: 73.1812 },
  Visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  Vizag: { lat: 17.6868, lng: 83.2185 },
  Vijayawada: { lat: 16.5062, lng: 80.648 },
  Mysuru: { lat: 12.2958, lng: 76.6394 },
  Mangaluru: { lat: 12.9141, lng: 74.856 },
  Thiruvananthapuram: { lat: 8.5241, lng: 76.9366 },
  Kozhikode: { lat: 11.2588, lng: 75.7804 },
  Guwahati: { lat: 26.1445, lng: 91.7362 },
  Patna: { lat: 25.5941, lng: 85.1376 },
  Bhubaneswar: { lat: 20.2961, lng: 85.8245 },
  Shimla: { lat: 31.1048, lng: 77.1734 },
  Amritsar: { lat: 31.634, lng: 74.8723 },
  Jodhpur: { lat: 26.2389, lng: 73.0243 },
  Udaipur: { lat: 24.5854, lng: 73.7125 },
  Agra: { lat: 27.1767, lng: 78.0081 },
};

const coordsForCity = (name) => {
  const key = String(name || '').trim();
  if (!key) return null;
  if (CITY_COORDS[key]) return CITY_COORDS[key];
  const found = Object.keys(CITY_COORDS).find(
    (row) => row.toLowerCase() === key.toLowerCase(),
  );
  return found ? CITY_COORDS[found] : null;
};

module.exports = { CITY_COORDS, coordsForCity };
