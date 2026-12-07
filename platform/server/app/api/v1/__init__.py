"""API v1 router aggregation."""

from fastapi import APIRouter

from app.admin.router import router as admin_router
from app.api.v1.health import router as health_router
from app.auth.router import router as auth_router
from app.context.router import router as context_router
from app.destinations.router import router as destinations_router
from app.itineraries.router import router as itineraries_router
from app.notifications.router import router as notifications_router
from app.preferences.router import router as preferences_router
from app.recommendations.router import router as recommendations_router
from app.trips.router import router as trips_router
from app.users.router import router as users_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router, tags=["Health"])
api_v1_router.include_router(auth_router, tags=["Authentication"])
api_v1_router.include_router(users_router, tags=["Users"])
api_v1_router.include_router(preferences_router, tags=["Preferences"])
api_v1_router.include_router(destinations_router, tags=["Destinations"])
api_v1_router.include_router(recommendations_router, tags=["Recommendations"])
api_v1_router.include_router(context_router, tags=["Context & Maps"])
api_v1_router.include_router(trips_router, tags=["Trips"])
api_v1_router.include_router(itineraries_router, tags=["Trip Knowledge Packages"])
api_v1_router.include_router(notifications_router, tags=["Notifications"])
api_v1_router.include_router(admin_router, tags=["Administration"])
