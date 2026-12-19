'use strict';
// No account data, access tokens or payment amounts on the lock screen.
const demo = new URL(self.location.href).searchParams.get('mode')==='demo';
self.addEventListener('push',event=>{
    event.waitUntil(self.registration.showNotification(demo?'FinBudget · Deneme bildirimi':'FinBudget · Ödeme hatırlatması',{
        body:demo?'Test başarılı. Panel kapalıyken de bildirim alabilirsin.':'Ödeme takviminde kontrol etmen gereken kayıtlar var.',
        tag:demo?'finbudget-test':'finbudget-payment'
    }));
});
self.addEventListener('notificationclick',event=>{
    event.notification.close();
    event.waitUntil((async()=>{
        const pages = await self.clients.matchAll({type:'window',includeUncontrolled:true});
        const page = pages.find(c=>new URL(c.url).pathname==='/');
        if (page) {
            await page.focus();
            page.postMessage({type:demo?'demo-reminder':'payment-reminder'});
        } else await self.clients.openWindow(demo?'/?reminder=demo':'/?reminder=payment');
    })());
});
