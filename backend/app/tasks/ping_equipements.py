from app.celery_app import celery_app
from app import taches


@celery_app.task(name="app.tasks.ping_equipements.ping_tous_les_equipements")
def ping_tous_les_equipements():
    return taches.ping_tous_les_equipements()
