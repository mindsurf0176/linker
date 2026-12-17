self.addEventListener("push",event=>{
  event.waitUntil(self.registration.showNotification("Linker",{
    body:self.navigator.language.startsWith("ko")?"Orca 작업 상태가 바뀌었습니다.":"Orca activity changed.",
    tag:"linker-activity"
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const pages=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const page=pages.find(p=>p.url===self.location.origin+"/");
    return page?page.focus():self.clients.openWindow("/");
  })());
});
