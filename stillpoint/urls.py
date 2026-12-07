from django.urls import path
from . import views


app_name = "stillpoint"

urlpatterns = [
    path('', views.timer, name='timer'),
    path('api/sessions/', views.sessions, name='sessions'),
    # the phone app, signed in by token (see views: "The phone app's API")
    path('api/app/sign-in/', views.app_sign_in, name='app_sign_in'),
    path('api/app/sign-out/', views.app_sign_out, name='app_sign_out'),
    path('api/app/sessions/', views.app_sessions, name='app_sessions'),
]
